import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const { createCodeRunner, parseCodeCommand } = require("../desktop/code-runner.js");

const provider = (presetId, model, extra = {}) => Core.normalizeProvider({
  type: "openai-compatible", presetId, model,
  baseUrl: "https://api.example.com/v1", apiKey: "x",
  contextTokens: 128000, maxOutputTokens: 16384, ...extra
});
const ask = (p, intensity, level, options) =>
  Core.providerRequest(p, [{ role: "user", content: "Hi" }], [], intensity, false, level, options);

test("reasoning stream fields surface as thinking, never as answer content", () => {
  const ds = Core.streamEventDelta(
    { choices: [{ delta: { reasoning_content: "plan step ", content: "" } }] }, "openai-compatible");
  assert.equal(ds.reasoning, "plan step ");
  assert.equal(ds.content, "");
  const glm = Core.streamEventDelta(
    { choices: [{ delta: { reasoning: "thinking aloud" } }] }, "openai-compatible");
  assert.equal(glm.reasoning, "thinking aloud");
  const mixed = Core.streamEventDelta(
    { choices: [{ delta: { reasoning_content: "r", content: "answer" }, finish_reason: "stop" }] },
    "openai-compatible");
  assert.equal(mixed.content, "answer");
  assert.equal(mixed.reasoning, "r");
  const parts = Core.streamEventDelta(
    { choices: [{ delta: { content: [{ type: "thinking", text: "t" }, { type: "text", text: "a" }] } }] },
    "openai-compatible");
  assert.equal(parts.reasoning, "t");
  assert.equal(parts.content, "a");
  assert.equal(Core.streamEventDelta(
    { message: { content: "", thinking: "ollama thought" } }, "ollama").reasoning, "ollama thought");
  assert.equal(Core.streamEventDelta(
    { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "claude thought" } },
    "anthropic-messages").reasoning, "claude thought");
  assert.equal(Core.streamEventDelta(
    { candidates: [{ content: { parts: [{ text: "gem thought", thought: true }, { text: "hi" }] } }] },
    "gemini-generate-content").reasoning, "gem thought");
  assert.equal(Core.streamEventDelta(
    { type: "response.reasoning_summary_text.delta", delta: "summary" },
    "openai-responses").reasoning, "summary");
});

test("non-stream reasoning fields are parsed separately from content", () => {
  const p = provider("tokenrouter", "deepseek/deepseek-v4.1-flash-1214-free");
  const result = Core.parseProviderResponse(p, {
    choices: [{ message: { content: "", reasoning_content: "all thinking" }, finish_reason: "length" }],
    usage: { prompt_tokens: 10, completion_tokens: 16384, total_tokens: 16394,
      completion_tokens_details: { reasoning_tokens: 16384 } }
  });
  assert.equal(result.content, "");
  assert.equal(result.reasoning, "all thinking");
  assert.equal(result.usage.reasoningTokens, 16384);
});

test("empty content after thinking budget is diagnosed with a raised-budget retry", () => {
  const diagnosis = Core.emptyContentDiagnosis(
    { content: "", reasoning: "x".repeat(500), toolCalls: [], finishReason: "length",
      usage: { reasoningTokens: 16384 } },
    { effectiveMaxOutputTokens: 16384 });
  assert.equal(diagnosis.empty, true);
  assert.equal(diagnosis.thinkingExhausted, true);
  assert.equal(diagnosis.suggestedMaxOutputTokens, 32768);
  assert.match(diagnosis.warning, /spent its output budget on thinking/);
  assert.match(diagnosis.warning, /16,384 reasoning tokens/);
  // Raised budget actually reaches the wire, above the intensity cap.
  const p = provider("tokenrouter", "deepseek/deepseek-v4.1-flash-1214-free");
  const retried = ask(p, "max", "max", { maxOutputTokensOverride: diagnosis.suggestedMaxOutputTokens });
  assert.equal(retried.body.max_tokens, 32768);
  assert.equal(retried.maxTokens, 32768);
  // Without the override the intensity cap still applies.
  assert.equal(ask(p, "max", "max").body.max_tokens, 16384);
  // A real answer, tool calls, and a plain empty reply are not misdiagnosed.
  assert.equal(Core.emptyContentDiagnosis({ content: "hi", reasoning: "r" }).empty, false);
  assert.equal(Core.emptyContentDiagnosis(
    { content: "", toolCalls: [{ name: "x" }], reasoning: "r" }).empty, false);
  const plain = Core.emptyContentDiagnosis({ content: "", reasoning: "", finishReason: "stop" });
  assert.equal(plain.thinkingExhausted, false);
  assert.match(plain.warning, /empty response/);
});

test("TokenRouter/OpenCode reasoning models get a native effort field; others stay honest", () => {
  const ds = provider("tokenrouter", "deepseek/deepseek-v4.1-flash-1214-free");
  assert.equal(ask(ds, "max", "max").body.reasoning_effort, "max");
  assert.equal(ask(ds, "deep", "high").body.reasoning_effort, "high");
  assert.equal(ask(ds, "balanced", "low").body.reasoning_effort, "low");
  const dsOff = ask(ds, "balanced", "off");
  assert.equal(dsOff.body.reasoning_effort, "low");
  assert.match(dsOff.plan.note, /cannot be fully disabled/);
  const glm = provider("tokenrouter", "z-ai/glm-5.3-flash-free");
  assert.equal(ask(glm, "deep", "high").body.reasoning_effort, "high");
  const glmMax = ask(glm, "max", "max");
  assert.equal(glmMax.body.reasoning_effort, "high");
  assert.match(glmMax.plan.note, /Max means high/);
  const zen = provider("opencode-zen", "deepseek-v4.1-flash-free",
    { baseUrl: "https://opencode.ai/zen/v1" });
  assert.equal(ask(zen, "max", "auto").body.reasoning_effort, "max");
  assert.equal(ask(zen, "eco", "auto").body.reasoning_effort, "low");
  // Non-reasoning gateway model and unknown custom gateway: no invented field.
  const plain = provider("tokenrouter", "some/plain-chat-model");
  assert.equal(ask(plain, "max", "max").body.reasoning_effort, undefined);
  assert.equal(ask(plain, "max", "max").plan.native, false);
  const custom = provider("custom-openai", "deepseek-v4.1-flash");
  assert.equal(ask(custom, "max", "max").body.reasoning_effort, undefined);
  assert.equal(ask(custom, "max", "max").plan.native, false);
});

test("runner allows bare node --test safely and still blocks inline code", async () => {
  assert.equal(parseCodeCommand("node --test").name, "node");
  assert.deepEqual(parseCodeCommand("node --test").args, ["--test"]);
  assert.ok(parseCodeCommand("node --test --test-reporter=spec"));
  assert.ok(parseCodeCommand("node --test tests/shop.test.mjs"));
  for (const bad of ["node", "node -e 1", "node --test -e 1", "node --test --import ./x.mjs",
    "node --eval 1", "node --test --env-file=.env"]) {
    assert.throws(() => parseCodeCommand(bad), undefined, bad);
  }
  // Real run: bare form discovers and runs the workspace test file.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentforge-122-"));
  try {
    fs.mkdirSync(path.join(dir, "tests"));
    fs.writeFileSync(path.join(dir, "tests", "ok.test.mjs"),
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("ok", () => assert.equal(1, 1));\n');
    const runner = createCodeRunner({ confirmAction: async () => true });
    const result = await runner.run({ command: "node --test", cwd: dir, workspaceRoots: [dir], timeoutMs: 30000 });
    assert.equal(result.exitCode, 0, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /pass 1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("app wires thinking progress and the one raised-budget retry", () => {
  const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /delta\.reasoning/);
  assert.match(app, /thinking-bubble/);
  assert.match(app, /emptyContentDiagnosis/);
  assert.match(app, /emptyThinkingRetried/);
  assert.match(app, /maxOutputTokensOverride/);
});
