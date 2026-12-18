import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Core from "../core.js";

const provider = (protocol, presetId = "custom-openai") => Core.normalizeProvider({
  name: "P", presetId, protocol, baseUrl: "https://api.example.com/v1",
  model: "m", apiKey: "k", contextTokens: 128000, maxOutputTokens: 2048
});

test("Gemini discovery reports inputTokenLimit/outputTokenLimit per model", () => {
  const details = Core.parseModelDiscoveryDetails(provider("google-generative-ai", "google-gemini"), { models: [
    { name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 1048576, outputTokenLimit: 65536 },
    { name: "models/embed", supportedGenerationMethods: ["embedContent"], inputTokenLimit: 2048, outputTokenLimit: 1 }
  ] });
  assert.deepEqual(details, [{ id: "gemini-3.5-flash-lite", contextTokens: 1048576, maxOutputTokens: 65536 }]);
  assert.deepEqual(Core.discoveredModelPatch(details[0]), {
    model: "gemini-3.5-flash-lite", contextTokens: 1048576, inputContextTokens: 1048576,
    maxOutputTokens: 65536, maxTokens: 65536
  });
});

test("Anthropic, OpenRouter, Groq, Mistral, vLLM and Ollama shapes", () => {
  const anthropic = Core.parseModelDiscoveryDetails(provider("anthropic-messages", "anthropic"), { data: [
    { id: "claude-sonnet-4-5", max_input_tokens: 200000, max_tokens: 64000 }] });
  assert.deepEqual(anthropic, [{ id: "claude-sonnet-4-5", contextTokens: 200000, maxOutputTokens: 64000 }]);

  const openrouter = Core.parseModelDiscoveryDetails(provider("openai-compatible", "openrouter"), { data: [
    { id: "openai/gpt-4o-mini", context_length: 128000, top_provider: { context_length: 128000, max_completion_tokens: 16384 } }] });
  assert.deepEqual(openrouter, [{ id: "openai/gpt-4o-mini", contextTokens: 128000, maxOutputTokens: 16384 }]);

  const groq = Core.parseModelDiscoveryDetails(provider("openai-compatible", "groq"), { data: [
    { id: "llama-3.3-70b-versatile", context_window: 131072, max_completion_tokens: 32768 }] });
  assert.deepEqual(groq, [{ id: "llama-3.3-70b-versatile", contextTokens: 131072, maxOutputTokens: 32768 }]);

  const mistral = Core.parseModelDiscoveryDetails(provider("openai-compatible", "mistral"), { data: [
    { id: "mistral-large-latest", max_context_length: 262144 }] });
  assert.deepEqual(mistral, [{ id: "mistral-large-latest", contextTokens: 262144, maxOutputTokens: 0 }]);

  const vllm = Core.parseModelDiscoveryDetails(provider("openai-compatible"), { data: [
    { id: "local-model", max_model_len: 32768 }] });
  assert.deepEqual(vllm, [{ id: "local-model", contextTokens: 32768, maxOutputTokens: 0 }]);

  const ollama = Core.parseModelDiscoveryDetails(
    Core.normalizeProvider({ name: "O", presetId: "ollama", protocol: "ollama", baseUrl: "http://localhost:11434", model: "llama3.1" }),
    { models: [{ name: "llama3.1", model_info: { "llama.context_length": 131072 } }] });
  assert.deepEqual(ollama, [{ id: "llama3.1", contextTokens: 131072, maxOutputTokens: 0 }]);
});

test("unreported or invalid limits never overwrite manual values", () => {
  const details = Core.parseModelDiscoveryDetails(provider("openai-chat-completions", "openai"), { data: [
    { id: "gpt-4o-mini" }, { id: "bad", context_length: 0, max_completion_tokens: -5 },
    { id: "tiny", context_length: 10, max_completion_tokens: 10 }] });
  assert.deepEqual(details.map((d) => d.id), ["bad", "gpt-4o-mini", "tiny"]);
  for (const detail of details) {
    assert.equal(detail.contextTokens, 0);
    assert.equal(detail.maxOutputTokens, 0);
    assert.deepEqual(Core.discoveredModelPatch(detail), { model: detail.id });
  }
  /* Oversized reported values clamp to the supported ceilings. */
  const huge = Core.parseModelDiscoveryDetails(provider("openai-compatible"), { data: [
    { id: "huge", context_length: 99999999, max_completion_tokens: 99999999 }] });
  assert.equal(huge[0].contextTokens, Core.TOKEN_LIMITS.input.max);
  assert.equal(huge[0].maxOutputTokens, Core.TOKEN_LIMITS.output.max);
  /* Backward compatible id list, dedupe prefers the entry with limits. */
  assert.deepEqual(Core.parseModelDiscovery(provider("openai-compatible"), { data: [
    { id: "a" }, { id: "a", context_length: 64000 }] }), ["a"]);
  assert.equal(Core.parseModelDiscoveryDetails(provider("openai-compatible"), { data: [
    { id: "a" }, { id: "a", context_length: 64000 }] })[0].contextTokens, 64000);
});

test("selecting a discovered model applies limits in editor and settings", () => {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /parseModelDiscoveryDetails\(provider, data\)/);
  assert.match(app, /Object\.assign\(provider, patch\)/);
  assert.match(app, /contextControl\.setValue\(detail\.contextTokens\)/);
  assert.match(app, /outputControl\.setValue\(detail\.maxOutputTokens\)/);
  assert.match(app, /discoveredLimits\.get\(model\.value\.trim\(\)\)/);
});
