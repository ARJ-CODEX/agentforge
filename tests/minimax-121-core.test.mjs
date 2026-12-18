import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");

const provider = (presetId, model, extra = {}) => Core.normalizeProvider({
  type: "openai-compatible", presetId, model,
  baseUrl: "https://api.example.com/v1", apiKey: "x",
  contextTokens: 128000, maxOutputTokens: 8192, ...extra
});
const ask = (p, intensity, level) =>
  Core.providerRequest(p, [{ role: "user", content: "Hi" }], [], intensity, false, level);

test("Gemini Off is actually off where allowed, and honest where it is not", () => {
  const flash = provider("google-gemini", "gemini-2.5-flash",
    { baseUrl: "https://generativelanguage.googleapis.com/v1beta" });
  // The 0 budget must reach the wire, not be deleted into the default.
  assert.equal(ask(flash, "balanced", "off").body.generationConfig.thinkingConfig.thinkingBudget, 0);
  const pro = provider("google-gemini", "gemini-2.5-pro",
    { baseUrl: "https://generativelanguage.googleapis.com/v1beta" });
  const proOff = ask(pro, "balanced", "off");
  assert.equal(proOff.body.generationConfig.thinkingConfig.thinkingBudget, 128);
  assert.match(proOff.plan.note, /cannot disable thinking/);
  const g3flash = provider("google-gemini", "gemini-3-flash",
    { baseUrl: "https://generativelanguage.googleapis.com/v1beta" });
  assert.equal(ask(g3flash, "balanced", "off").body.generationConfig.thinkingConfig.thinkingLevel, "minimal");
  const g3pro = provider("google-gemini", "gemini-3-pro",
    { baseUrl: "https://generativelanguage.googleapis.com/v1beta" });
  assert.equal(ask(g3pro, "balanced", "off").body.generationConfig.thinkingConfig.thinkingLevel, "low");
  // Pro rejects "medium": Auto/Balanced must not send it.
  assert.equal(ask(g3pro, "balanced", "auto").body.generationConfig.thinkingConfig.thinkingLevel, "low");
});

test("o-series and Codex never receive reasoning_effort minimal", () => {
  for (const model of ["o1", "o3", "o4-mini", "gpt-5-codex"]) {
    assert.equal(ask(provider("openai", model), "balanced", "off").body.reasoning_effort, "low", model);
  }
  assert.equal(ask(provider("openai", "gpt-5"), "balanced", "off").body.reasoning_effort, "minimal");
});

test("thinking budgets are clamped to effective output and the note matches the body", () => {
  const gemini = provider("google-gemini", "gemini-2.5-flash",
    { baseUrl: "https://generativelanguage.googleapis.com/v1beta" });
  const ecoHigh = ask(gemini, "eco", "high");
  assert.equal(ecoHigh.body.generationConfig.maxOutputTokens, 1024);
  assert.equal(ecoHigh.body.generationConfig.thinkingConfig.thinkingBudget, 768);
  assert.match(ecoHigh.plan.note, /768 tokens applied/);
  const anthropic = provider("anthropic", "claude-sonnet-4-5",
    { baseUrl: "https://api.anthropic.com/v1", maxOutputTokens: 1024 });
  const dropped = ask(anthropic, "eco", "low");
  assert.equal(dropped.body.thinking, undefined);
  assert.match(dropped.plan.note, /Thinking is omitted/);
  assert.equal(dropped.plan.appliedThinkingBudget, 0);
  const roomy = provider("anthropic", "claude-sonnet-4-5",
    { baseUrl: "https://api.anthropic.com/v1", maxOutputTokens: 16384 });
  const clamped = ask(roomy, "balanced", "max");
  assert.equal(clamped.body.thinking.budget_tokens, 3840);
  assert.match(clamped.plan.note, /3,840 tokens applied/);
});

test("native reasoning fields are not sent to third-party gateways", () => {
  const gateway = Core.normalizeProvider({
    type: "openai-compatible", presetId: "custom-openai",
    protocol: "openai-chat-completions", model: "gpt-5",
    baseUrl: "https://gateway.example/v1", apiKey: "x",
    contextTokens: 128000, maxOutputTokens: 8192
  });
  const req = ask(gateway, "balanced", "high");
  assert.equal(req.body.reasoning_effort, undefined);
  assert.equal(req.body.reasoning, undefined);
  assert.equal(req.plan.native, false);
  assert.match(req.plan.note, /third-party gateway/);
  const anthropicGateway = Core.normalizeProvider({
    type: "openai-compatible", presetId: "custom-openai",
    protocol: "anthropic-messages", model: "claude-sonnet-4-5",
    baseUrl: "https://gateway.example/v1", apiKey: "x",
    contextTokens: 128000, maxOutputTokens: 8192
  });
  assert.equal(ask(anthropicGateway, "balanced", "high").body.thinking, undefined);
  // OpenRouter is a gateway with its own documented reasoning field.
  assert.deepEqual(ask(provider("openrouter", "openai/gpt-5"), "balanced", "off").body.reasoning,
    { effort: "none" });
});

test("context usage reserve is validated and null-safe", () => {
  assert.equal(Core.contextUsageModel([], [], null).inputLimit, 128000);
  const over = Core.contextUsageModel([{ role: "user", content: "hi" }], [],
    provider("openai", "gpt-5", { contextTokens: 1024, maxOutputTokens: 1000000 }), "max");
  assert.equal(over.reserveExceedsLimit, true);
  assert.ok(over.outputReserve <= over.inputLimit);
  assert.match(over.warning, /exceeds the input context limit/);
});

test("input budgeter is linear-time and keeps a valid history window", () => {
  const messages = [{ role: "system", content: "s".repeat(400) }];
  for (let i = 0; i < 500; i++) {
    messages.push({ role: i % 2 ? "assistant" : "user", content: "x".repeat(4000) });
  }
  const started = Date.now();
  const budgeted = Core.applyInputTokenBudget(messages, [], 8000);
  assert.ok(Date.now() - started < 2000, "budgeter must not freeze on long histories");
  assert.ok(budgeted.estimatedInputTokens <= 8000);
  const firstNonSystem = budgeted.messages.find((m) => m.role !== "system");
  assert.equal(firstNonSystem.role, "user");
});

test("CJK, attachment, image, and system-heavy input stay within budget", () => {
  const cjk = Core.applyInputTokenBudget(
    [{ role: "system", content: "sys" }, { role: "user", content: "漢".repeat(10000) }], [], 1024);
  assert.ok(cjk.estimatedInputTokens <= 1024, `CJK estimate ${cjk.estimatedInputTokens}`);

  const attachments = Array.from({ length: 10 }, (_, i) => ({
    kind: "text", name: `f${i}.txt`, extractedText: "y".repeat(20000)
  }));
  const withAttachments = Core.applyInputTokenBudget(
    [{ role: "user", content: "q", attachments }], [], 1024);
  assert.ok(withAttachments.estimatedInputTokens <= 1024);
  assert.ok(withAttachments.messages[0].attachments.length > 1,
    "attachment allowance is shared, not first-takes-all");

  const images = Array.from({ length: 10 }, (_, i) => ({
    kind: "image", name: `i${i}.png`,
    previewDataUrl: "data:image/png;base64," + "A".repeat(1000), extractedText: ""
  }));
  const withImages = Core.applyInputTokenBudget(
    [{ role: "user", content: "look", attachments: images }], [], 1024);
  assert.ok(withImages.estimatedInputTokens <= 1024);
  assert.equal(withImages.droppedImages, 10);
  assert.match(withImages.warning, /image attachment/);

  const systemHeavy = [];
  for (let i = 0; i < 50; i++) systemHeavy.push({ role: "system", content: `s${i} ` + " ".repeat(400) });
  systemHeavy.push({ role: "user", content: "final question" });
  const budgeted = Core.applyInputTokenBudget(systemHeavy, [], 1024);
  assert.ok(budgeted.estimatedInputTokens <= 1024);
  assert.equal(budgeted.messages.at(-1).content, "final question");
});

test("AI proposals canonicalize case, expire stale labels, and handle CRLF/fences", () => {
  const parsed = Core.parseCodeProposals("File: src/app.js\n```js\nnew\n```",
    { existingPaths: ["Src/App.js"] });
  assert.equal(parsed.files[0].path, "Src/App.js");
  assert.equal(parsed.files[0].proposedPath, "src/app.js");

  const project = Core.normalizeCodeProject({ name: "P", files: [{ path: "Src/App.js", content: "old" }] });
  const [check] = Core.validateCodeProposal(project, [{ path: "src/app.js", content: "new" }]);
  assert.equal(check.path, "Src/App.js");
  assert.equal(check.exists, true);
  assert.ok(check.warnings.some((w) => /case differs/.test(w)));

  const stale = Core.parseCodeProposals(
    "File: src/a.js\nprose\nmore prose\nstill more\n```js\nconst x = 1;\n```");
  assert.equal(stale.files.length, 0);

  assert.equal(Core.extractCodeProposal("```js\r\nconst x = 1;\r\n```").content, "const x = 1;");
  const nested = Core.parseCodeProposals(
    "File: README.md\n````md\n# hi\n```js\ninner\n```\n````");
  assert.match(nested.files[0].content, /inner/);
  assert.equal(Core.parseCodeProposals("```js src/a.js\nconst x = 1;\n```").files[0].path, "src/a.js");
});

test("tool output caps are honored exactly and keep the tail", () => {
  const text = Array.from({ length: 1000 }, (_, i) => `line${i} ` + "x".repeat(100)).join("\n");
  const capped = Core.truncateToolOutput(text, { maxLines: 10, maxBytes: 1024 });
  assert.ok(capped.outputLines <= 10);
  assert.ok(capped.bytes <= 1024);
  assert.match(capped.text, /line999/);
  const small = Core.truncateToolOutput(text, { maxLines: 5, maxBytes: 100 });
  assert.ok(small.outputLines <= 5);
  assert.ok(small.bytes <= 100);
  assert.equal(Core.truncateToolOutput("a\nb\n", {}).lines, 2);
});

test("regex replace implements standard $ substitution", () => {
  const project = (content) => Core.normalizeCodeProject({ name: "P", files: [{ path: "a.js", content }] });
  const replaced = Core.codeReplace(project("hello world"), "(h)ello", "$1x $$ $2 $10 $&", { regex: true });
  assert.equal(replaced.project.files[0].draft, "hx $ $2 h0 hello world");
  const named = Core.codeReplace(project("hello"), "(?<w>h)ello", "$<w>! $<nope>", { regex: true });
  assert.equal(named.project.files[0].draft, "h! $<nope>");
  const literal = Core.codeReplace(project("hello"), "hello", "$1 $$", { regex: false });
  assert.equal(literal.project.files[0].draft, "$1 $$");
});

test("plan and test-output parsing reject false positives", () => {
  assert.deepEqual(
    Core.parseCodingPlan("1. Alpha step\ncontinuation\n2. Beta step\n```\n1. code list\n- code bullet\n```\n2024. year thing")
      .map((s) => s.title),
    ["Alpha step", "Beta step"]);
  assert.equal(Core.parseTestOutput("All good, no errors in src/a.js:10").failures.length, 0);
  assert.equal(Core.parseTestOutput("src/a.js:10: const errorHandler = 1;").failures.length, 0);
  const mocha = Core.parseTestOutput("10 passing\n2 failing");
  assert.equal(mocha.passed, 10);
  assert.equal(mocha.failed, 2);
  assert.equal(mocha.clean, false);
  assert.equal(Core.parseTestOutput("not ok is a phrase in docs").clean, false);
  assert.equal(Core.parseTestOutput("10 passed, 0 failed\nerror handling improved in src/a.js:5").clean, true);
});

test("project load reports dropped files instead of deleting silently", () => {
  const project = Core.normalizeCodeProject({ name: "P", files: [
    { path: "a.exe", content: "x" },
    { path: "src/A.js", content: "1" },
    { path: "SRC/a.js", content: "2" },
    { path: "big.js", content: "x".repeat(600000) }
  ] });
  assert.deepEqual(project.files.map((f) => f.path).sort(), ["big.js", "src/A.js"]);
  assert.equal(project.loadReport.droppedFileCount, 2);
  assert.deepEqual(project.loadReport.truncatedFiles, ["big.js"]);
  assert.ok(project.loadReport.warnings.length >= 2);
  // Identical content/draft counts once against the project limit.
  const many = Core.normalizeCodeProject({ name: "P", files: Array.from({ length: 8 }, (_, i) => ({
    path: `src/b${i}.js`, content: "x".repeat(500000)
  })) });
  assert.equal(many.files.length, 8);
  assert.equal(many.loadReport, undefined);
});

test("daily schedules keep wall-clock time across DST and mark missed correctly", () => {
  const previousTz = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const runAt = new Date(2026, 2, 7, 9, 0).getTime(); // day before spring forward
    const daily = Core.normalizeSchedule({ title: "D", runAt, repeat: "daily" });
    const advanced = Core.advanceSchedule(daily, runAt + 1000);
    assert.equal(new Date(advanced.runAt).getHours(), 9);
    assert.equal(new Date(Core.nextScheduleRun(daily, runAt + 1000)).getHours(), 9);
    const fall = Core.normalizeSchedule({
      title: "D", runAt: new Date(2026, 9, 31, 9, 0).getTime(), repeat: "daily"
    });
    assert.equal(new Date(Core.advanceSchedule(fall, fall.runAt + 1000).runAt).getHours(), 9);
  } finally {
    if (previousTz === undefined) delete process.env.TZ;
    else process.env.TZ = previousTz;
  }
  const t0 = 1800000000000, DAY = 86400000;
  const daily = Core.normalizeSchedule({ title: "D", runAt: t0, repeat: "daily" });
  // Firing exactly on a later occurrence is done, with skips counted.
  const onTime = Core.advanceSchedule(daily, t0 + DAY);
  assert.equal(onTime.lastStatus, "done");
  assert.equal(onTime.missedOccurrences, 1);
  assert.equal(Core.advanceSchedule(daily, t0 + 2.5 * DAY).lastStatus, "missed");
  // Manual early run does not consume the upcoming occurrence.
  const early = Core.advanceSchedule(daily, t0 - 3600000);
  assert.equal(early.runAt, t0);
  assert.equal(early.lastStatus, "done");
});
