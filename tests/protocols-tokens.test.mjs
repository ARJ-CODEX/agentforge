import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const tools = [{
  type: "function",
  function: {
    name: "calculator",
    description: "Calculate an expression.",
    parameters: { type: "object", properties: { expression: { type: "string" } }, required: ["expression"] }
  }
}];
const history = [
  { role: "system", content: "Be accurate." },
  { role: "user", content: "What is 17 + 25?" },
  { role: "assistant", content: "", tool_calls: [{ id: "call-1", type: "function", function: { name: "calculator", arguments: "{\"expression\":\"17+25\"}" }, thoughtSignature: "sig-1" }] },
  { role: "tool", tool_call_id: "call-1", name: "calculator", content: "42" },
  { role: "user", content: "Answer now." }
];
function provider(protocol, extra = {}) {
  return Core.normalizeProvider({
    id: `p-${protocol}`,
    name: protocol,
    presetId: "custom-openai",
    protocol,
    baseUrl: protocol === "ollama" ? "http://localhost:11434/v1" : "https://api.example.com/v1",
    model: protocol === "google-generative-ai" ? "gemini-3.5-flash-lite" : "model-1",
    apiKey: "secret-key-123",
    contextTokens: "128k",
    maxOutputTokens: "8k",
    ...extra
  });
}

test("API protocol selector has exactly the six required labels in order", () => {
  assert.deepEqual(Core.API_PROTOCOLS.map((item) => item.label), [
    "OpenAI Chat Completions",
    "OpenAI Responses",
    "Anthropic Messages",
    "Google Generative AI",
    "OpenAI Compatible",
    "Ollama"
  ]);
  const app = read("app.js");
  assert.match(app, /Core\.API_PROTOCOLS\.map/);
  assert.match(app, /field\("API protocol", protocol\)/);
  assert.doesNotMatch(app, /Temperature|temperature|top_p|Top-P|Top P/);
});

test("token limits parse shorthand, validate ranges, and migrate legacy fields", () => {
  assert.equal(Core.parseTokenLimitInput("128k", "input").value, 128000);
  assert.equal(Core.parseTokenLimitInput("1m", "input").value, 1000000);
  assert.equal(Core.parseTokenLimitInput("1.5m", "input").value, 1500000);
  assert.equal(Core.parseTokenLimitInput("128,000", "input").value, 128000);
  assert.equal(Core.parseTokenLimitInput("8k", "output").value, 8000);
  assert.equal(Core.parseTokenLimitInput("12", "input").ok, false);
  assert.equal(Core.parseTokenLimitInput("999m", "input").ok, false);
  assert.equal(Core.parseTokenLimitInput("abc", "output").ok, false);
  assert.equal(Core.parseTokenLimitInput(-5, "output").ok, false);
  assert.equal(Core.formatTokenLimit(128000), "128k (128,000)");
  assert.equal(Core.formatTokenLimit(1000000), "1m (1,000,000)");

  const legacy = Core.normalizeProvider({ id: "old", name: "Old", type: "openai-compatible", presetId: "custom-openai", baseUrl: "https://api.example.com/v1", model: "m", maxTokens: 4096, temperature: 0.2 });
  assert.equal(legacy.protocol, "openai-compatible");
  assert.equal(legacy.contextTokens, 128000);
  assert.equal(legacy.maxOutputTokens, 4096);
  assert.equal(legacy.maxTokens, 4096);
  assert.equal(legacy.temperature, 0.2);

  const aliases = Core.normalizeProvider({ id: "a", name: "A", protocol: "responses", baseUrl: "https://api.example.com/v1", model: "m", inputTokenLimit: "200k", outputTokenLimit: "16k" });
  assert.equal(aliases.protocol, "openai-responses");
  assert.equal(aliases.contextTokens, 200000);
  assert.equal(aliases.maxOutputTokens, 16000);

  const hostile = Core.normalizeProvider({ id: "h", name: "H", protocol: "evil", baseUrl: "https://api.example.com/v1", model: "m", contextTokens: "999m", maxOutputTokens: -1 });
  assert.equal(hostile.protocol, "openai-compatible");
  assert.ok(hostile.contextTokens <= Core.TOKEN_LIMITS.input.max);
  assert.ok(hostile.maxOutputTokens >= Core.TOKEN_LIMITS.output.min);
});

test("every protocol builds the correct endpoint, auth, tools, and output field", () => {
  const expected = {
    "openai-chat-completions": { url: /\/chat\/completions$/, output: (body) => body.max_completion_tokens },
    "openai-responses": { url: /\/responses$/, output: (body) => body.max_output_tokens },
    "anthropic-messages": { url: /\/messages$/, output: (body) => body.max_tokens },
    "google-generative-ai": { url: /streamGenerateContent\?alt=sse$/, output: (body) => body.generationConfig.maxOutputTokens },
    "openai-compatible": { url: /\/chat\/completions$/, output: (body) => body.max_tokens },
    ollama: { url: /\/api\/chat$/, output: (body) => body.options.num_predict }
  };
  for (const item of Core.API_PROTOCOLS) {
    const p = provider(item.id);
    const request = Core.providerRequest(p, history, tools, "deep", true);
    assert.equal(request.protocol, item.id);
    assert.match(request.url, expected[item.id].url, item.id);
    assert.equal(expected[item.id].output(request.body), 8000, item.id);
    assert.equal(request.configuredMaxOutputTokens, 8000);
    assert.equal(request.maxOutputTokens, 8000);
    assert.equal(request.contextTokens, 128000);
    assert.doesNotMatch(JSON.stringify(request.body), /secret-key-123|temperature|top_p/, item.id);
    if (item.id === "anthropic-messages") {
      assert.equal(request.headers["x-api-key"], "secret-key-123");
      assert.equal(request.headers["anthropic-version"], "2023-06-01");
      assert.equal(request.body.tools[0].input_schema.type, "object");
      assert.equal(request.body.messages[2].content[0].type, "tool_result");
    } else if (item.id === "google-generative-ai") {
      assert.equal(request.headers["x-goog-api-key"], "secret-key-123");
      assert.ok(request.body.tools[0].functionDeclarations);
      assert.equal(request.body.contents[1].parts[0].thoughtSignature, "sig-1");
      assert.equal(request.body.contents[2].parts[0].functionResponse.name, "calculator");
    } else if (item.id === "openai-responses") {
      assert.equal(request.headers.Authorization, "Bearer secret-key-123");
      assert.equal(request.body.instructions, "Be accurate.");
      assert.equal(request.body.store, false);
      assert.equal(request.body.tools[0].name, "calculator");
      assert.equal(request.body.tools[0].function, undefined);
      assert.ok(request.body.input.some((row) => row.type === "function_call" && row.call_id === "call-1"));
      assert.ok(request.body.input.some((row) => row.type === "function_call_output" && row.output === "42"));
    } else if (item.id === "ollama") {
      assert.equal(p.baseUrl, "http://localhost:11434");
      assert.equal(request.body.options.num_ctx, 128000);
      assert.equal(request.body.messages[3].tool_name, "calculator");
      assert.equal(request.body.messages[2].tool_calls[0].function.arguments.expression, "17+25");
    } else {
      assert.equal(request.headers.Authorization, "Bearer secret-key-123");
      assert.equal(request.body.tools[0].function.name, "calculator");
      assert.equal(request.body.stream_options.include_usage, true);
    }
  }
});

test("output maximum is never exceeded by intensity or thinking budgets", () => {
  for (const item of Core.API_PROTOCOLS) {
    const p = provider(item.id, { maxOutputTokens: 1500, model: item.id === "anthropic-messages" ? "claude-sonnet-4-5" : item.id === "google-generative-ai" ? "gemini-2.5-flash" : "gpt-5.2" });
    const request = Core.providerRequest(p, history, tools, "max", false);
    assert.equal(request.maxOutputTokens, 1500, item.id);
    const bodyText = JSON.stringify(request.body);
    assert.doesNotMatch(bodyText, /16384/, item.id);
    if (item.id === "anthropic-messages") assert.ok(!request.body.thinking || request.body.thinking.budget_tokens < request.body.max_tokens);
    if (item.id === "google-generative-ai") assert.ok(!request.body.generationConfig.thinkingConfig || request.body.generationConfig.thinkingConfig.thinkingBudget < request.body.generationConfig.maxOutputTokens);
  }
  const eco = Core.providerRequest(provider("openai-compatible", { maxOutputTokens: "128k" }), history, [], "eco", false);
  assert.equal(eco.configuredMaxOutputTokens, 128000);
  assert.equal(eco.maxOutputTokens, 1024);
});

test("input budget truncates oldest history, preserves tool groups, and warns", () => {
  const messages = [
    { role: "system", content: "System ".repeat(100) },
    { role: "user", content: "old question ".repeat(300) },
    { role: "assistant", content: "", tool_calls: [{ id: "old-call", type: "function", function: { name: "calculator", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "old-call", name: "calculator", content: "old result ".repeat(200) },
    { role: "user", content: "latest question" }
  ];
  const budgeted = Core.applyInputTokenBudget(messages, tools, 1024);
  assert.equal(budgeted.truncated, true);
  assert.ok(budgeted.estimatedInputTokens <= 1024);
  assert.ok(budgeted.droppedMessages >= 1);
  assert.match(budgeted.warning, /Input context limit applied/);
  assert.equal(budgeted.messages.at(-1).content, "latest question");
  const hasOldToolResult = budgeted.messages.some((message) => message.role === "tool" && message.tool_call_id === "old-call");
  const hasOldToolCall = budgeted.messages.some((message) => Array.isArray(message.tool_calls) && message.tool_calls.some((call) => call.id === "old-call"));
  assert.equal(hasOldToolResult, hasOldToolCall);

  const tiny = Core.applyInputTokenBudget([
    { role: "system", content: "s".repeat(20000) },
    { role: "user", content: "u".repeat(20000) }
  ], Core.builtinToolDefinitions(), 1024);
  assert.ok(tiny.estimatedInputTokens <= 1024);
  assert.match(JSON.stringify(tiny.messages), /truncated older input/);

  const many = Array.from({ length: 1000 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `message ${i} ${"x".repeat(200)}` }));
  const stress = Core.applyInputTokenBudget(many, Core.builtinToolDefinitions(), 8000);
  assert.ok(stress.estimatedInputTokens <= 8000);
  assert.match(stress.messages.at(-1).content, /message 999/);
});

test("non-streaming responses and usage parse for every protocol", () => {
  const cases = {
    "openai-chat-completions": {
      data: { choices: [{ message: { content: "42", tool_calls: [{ id: "c1", function: { name: "calculator", arguments: "{}" } }] }, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_tokens_details: { cached_tokens: 2 }, completion_tokens_details: { reasoning_tokens: 3 } } },
      input: 10, output: 5, reasoning: 3, cached: 2
    },
    "openai-responses": {
      data: { status: "completed", output: [
        { type: "message", content: [{ type: "output_text", text: "42" }] },
        { type: "function_call", call_id: "c1", name: "calculator", arguments: "{}" }
      ], usage: { input_tokens: 11, output_tokens: 6, total_tokens: 17, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 2 } } },
      input: 11, output: 6, reasoning: 2, cached: 4
    },
    "anthropic-messages": {
      data: { content: [{ type: "text", text: "42" }, { type: "tool_use", id: "c1", name: "calculator", input: {} }], stop_reason: "tool_use",
        usage: { input_tokens: 10, cache_creation_input_tokens: 3, cache_read_input_tokens: 4, output_tokens: 5, output_tokens_details: { thinking_tokens: 2 } } },
      input: 17, output: 5, reasoning: 2, cached: 4
    },
    "google-generative-ai": {
      data: { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "42" }, { functionCall: { id: "c1", name: "calculator", args: {} }, thoughtSignature: "sig" }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3, cachedContentTokenCount: 2, totalTokenCount: 18 } },
      input: 10, output: 8, reasoning: 3, cached: 2
    },
    "openai-compatible": {
      data: { choices: [{ message: { content: "42" }, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 } },
      input: 7, output: 2, reasoning: 0, cached: 0
    },
    ollama: {
      data: { message: { content: "42", tool_calls: [{ function: { name: "calculator", arguments: {} } }] }, done: true, done_reason: "stop", prompt_eval_count: 12, eval_count: 4 },
      input: 12, output: 4, reasoning: 0, cached: 0
    }
  };
  for (const [protocol, item] of Object.entries(cases)) {
    const parsed = Core.parseProviderResponse(provider(protocol), item.data);
    assert.equal(parsed.content, "42", protocol);
    assert.equal(parsed.usage.inputTokens, item.input, protocol);
    assert.equal(parsed.usage.outputTokens, item.output, protocol);
    assert.equal(parsed.usage.reasoningTokens, item.reasoning, protocol);
    assert.equal(parsed.usage.cachedTokens, item.cached, protocol);
    if (protocol !== "openai-compatible") assert.equal(parsed.toolCalls[0].name, "calculator", protocol);
  }
});

test("stream events parse text, tools, usage, finish, and errors for every protocol", () => {
  const streams = {
    "openai-chat-completions": [
      { choices: [{ delta: { content: "4" } }] },
      { choices: [{ delta: { content: "2", tool_calls: [{ index: 0, id: "c1", function: { name: "calculator", arguments: "{\"expression\":" } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "\"17+25\"}" } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
    ],
    "openai-responses": [
      { type: "response.output_text.delta", delta: "42", output_index: 0 },
      { type: "response.output_item.added", output_index: 1, item: { type: "function_call", call_id: "c1", name: "calculator" } },
      { type: "response.function_call_arguments.delta", output_index: 1, delta: "{\"expression\":" },
      { type: "response.function_call_arguments.done", output_index: 1, name: "calculator", arguments: "{\"expression\":\"17+25\"}" },
      { type: "response.completed", response: { status: "completed", usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } }
    ],
    "anthropic-messages": [
      { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 1 } } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "42" } },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "c1", name: "calculator", input: {} } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\"expression\":\"17+25\"}" } },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { input_tokens: 10, output_tokens: 5 } },
      { type: "message_stop" }
    ],
    "google-generative-ai": [
      { candidates: [{ content: { parts: [{ text: "42" }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } },
      { candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { id: "c1", name: "calculator", args: { expression: "17+25" } }, thoughtSignature: "sig" }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 1, totalTokenCount: 16 } }
    ],
    "openai-compatible": [
      { choices: [{ delta: { content: "42" }, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 } }
    ],
    ollama: [
      { message: { content: "4" }, done: false },
      { message: { content: "2", tool_calls: [{ function: { name: "calculator", arguments: { expression: "17+25" } } }] }, done: true, done_reason: "stop", prompt_eval_count: 12, eval_count: 4 }
    ]
  };
  for (const [protocol, events] of Object.entries(streams)) {
    const p = provider(protocol);
    let content = "";
    let calls = [];
    let usage = null;
    for (const event of events) {
      const delta = Core.streamEventDelta(event, p.adapter);
      content += delta.content;
      calls = Core.mergeToolCallFragments(calls, delta.fragments);
      if (delta.usage) usage = delta.usage;
    }
    assert.equal(content, "42", protocol);
    assert.ok(usage && usage.totalTokens > 0, protocol);
    if (protocol !== "openai-compatible") {
      const normalized = Core.normalizeToolCalls(calls);
      assert.equal(normalized[0].name, "calculator", protocol);
      assert.match(normalized[0].argumentsText, /17\+25/, protocol);
    }
  }
  assert.equal(Core.streamEventDelta({ type: "error", error: { type: "overloaded_error", message: "Busy" } }, "anthropic-messages").error.message, "Busy");
  assert.equal(Core.streamEventDelta({ type: "response.failed", response: { error: { code: "server_error", message: "Failed" } } }, "openai-responses").error.message, "Failed");
  assert.equal(Core.streamEventDelta({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota" } }, "gemini-generate-content").error.message, "Quota");
});

test("model discovery uses protocol auth and parses bounded model lists", () => {
  for (const item of Core.API_PROTOCOLS) {
    const p = provider(item.id);
    const request = Core.modelDiscoveryRequest(p);
    assert.ok(request, item.id);
    if (item.id === "ollama") assert.match(request.url, /\/api\/tags$/);
    else assert.match(request.url, /\/models$/);
    if (item.id === "anthropic-messages") assert.equal(request.headers["x-api-key"], "secret-key-123");
    if (item.id === "google-generative-ai") assert.equal(request.headers["x-goog-api-key"], "secret-key-123");
  }
  assert.deepEqual(Core.parseModelDiscovery(provider("google-generative-ai"), { models: [
    { name: "models/gemini-a", supportedGenerationMethods: ["generateContent"] },
    { name: "models/embed", supportedGenerationMethods: ["embedContent"] }
  ] }), ["gemini-a"]);
  assert.deepEqual(Core.parseModelDiscovery(provider("ollama"), { models: [{ name: "llama3.1" }, { model: "qwen3" }] }), ["llama3.1", "qwen3"]);
});

test("provider errors classify protocol shapes, retry dates, and redact keys", () => {
  const shapes = [
    { error: { message: "bad secret-key-123", type: "invalid_request_error" } },
    { error: { message: "quota", status: "RESOURCE_EXHAUSTED" } },
    { error: "model not found" },
    { response: { error: { message: "failed", code: "server_error" } } }
  ];
  for (const shape of shapes) {
    const error = Core.providerError(429, shape, { "retry-after": new Date(Date.now() + 65000).toUTCString() }, "secret-key-123");
    assert.equal(error.kind, "rate-limit");
    assert.ok(error.retryAfterSeconds >= 60 && error.retryAfterSeconds <= 66);
    assert.doesNotMatch(error.message, /secret-key-123/);
  }
  assert.equal(Core.providerError(401, shapes[0], {}, "").kind, "auth");
  assert.equal(Core.providerError(404, shapes[2], {}, "").kind, "not-found");
  assert.equal(Core.providerError(500, shapes[3], {}, "").kind, "provider");
});

async function mockStream(protocol, chunks, { cancelAfterFirst = false, status = 200 } = {}) {
  const p = provider(protocol);
  const request = Core.providerRequest(p, history, tools, "balanced", true);
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(streamController) {
      let index = 0;
      const push = () => {
        if (controller.signal.aborted) return;
        if (index >= chunks.length) { streamController.close(); return; }
        streamController.enqueue(encoder.encode(chunks[index++]));
        setTimeout(push, 1);
      };
      push();
    }
  });
  const response = new Response(body, { status, headers: { "content-type": protocol === "ollama" ? "application/x-ndjson" : "text/event-stream" } });
  let content = "";
  let calls = [];
  let usage = null;
  let streamError = null;
  const handle = (event) => {
    const delta = Core.streamEventDelta(event, p.adapter);
    content += delta.content;
    calls = Core.mergeToolCallFragments(calls, delta.fragments);
    if (delta.usage) usage = delta.usage;
    if (delta.error) streamError = delta.error;
    if (cancelAfterFirst && content) controller.abort(new Error("Cancelled by user."));
  };
  const parser = protocol === "ollama" ? Core.createNdjsonParser(handle) : Core.createSseParser(handle);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      if (controller.signal.aborted) throw controller.signal.reason;
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
      if (controller.signal.aborted) throw controller.signal.reason;
    }
    parser.push(decoder.decode());
    parser.flush();
  } catch (error) {
    error.partialContent = content;
    throw error;
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  if (!response.ok) throw Core.providerError(response.status, { error: { message: "mock error" } }, {}, p.apiKey);
  if (streamError) throw new Error(streamError.message);
  return { request, content, calls: Core.normalizeToolCalls(calls), usage };
}

test("mock transport streams, cancels with partial text, and reports errors per protocol", async () => {
  const sse = (events) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`);
  const cases = {
    "openai-chat-completions": sse([{ choices: [{ delta: { content: "4" } }] }, { choices: [{ delta: { content: "2" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }]),
    "openai-responses": sse([{ type: "response.output_text.delta", delta: "4" }, { type: "response.output_text.delta", delta: "2" }, { type: "response.completed", response: { usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 } } }]),
    "anthropic-messages": sse([{ type: "content_block_delta", delta: { type: "text_delta", text: "4" } }, { type: "content_block_delta", delta: { type: "text_delta", text: "2" } }, { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { input_tokens: 3, output_tokens: 2 } }, { type: "message_stop" }]),
    "google-generative-ai": sse([{ candidates: [{ content: { parts: [{ text: "4" }] } }] }, { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "2" }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } }]),
    "openai-compatible": sse([{ choices: [{ delta: { content: "4" } }] }, { choices: [{ delta: { content: "2" }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }]),
    ollama: [`${JSON.stringify({ message: { content: "4" }, done: false })}\n`, `${JSON.stringify({ message: { content: "2" }, done: true, prompt_eval_count: 3, eval_count: 2 })}\n`]
  };
  for (const [protocol, chunks] of Object.entries(cases)) {
    const result = await mockStream(protocol, chunks);
    assert.equal(result.content, "42", protocol);
    assert.equal(result.usage.totalTokens, 5, protocol);
    await assert.rejects(() => mockStream(protocol, chunks, { cancelAfterFirst: true }), (error) => {
      assert.equal(error.partialContent, "4", protocol);
      return true;
    });
    await assert.rejects(() => mockStream(protocol, chunks, { status: 429 }), /Rate limit|mock error/);
  }
});

test("usage state and aggregation preserve protocol, input/output, limits, and truncation", () => {
  const now = Date.now();
  const state = Core.normalizeState({
    providers: [provider("openai-responses")],
    agents: [{ id: "a", name: "Agent", providerId: "p-openai-responses" }],
    usageEvents: [{
      at: now, provider: "P", protocol: "openai-responses", model: "m", agent: "Agent", intensity: "deep",
      tokens: 15, inputTokens: 10, outputTokens: 5, contextTokens: 128000, maxOutputTokens: 8000,
      effectiveMaxOutputTokens: 8000, estimatedInputTokens: 9, inputTruncated: true, estimated: false
    }]
  });
  assert.equal(state.providers[0].protocol, "openai-responses");
  assert.equal(state.usageEvents[0].promptTokens, 10);
  assert.equal(state.usageEvents[0].completionTokens, 5);
  const usage = Core.aggregateUsage(state.usageEvents, now);
  assert.equal(usage.daily.inputTokens, 10);
  assert.equal(usage.daily.outputTokens, 5);
  assert.equal(usage.daily.inputTruncated, 1);
  assert.equal(usage.byProtocol["openai-responses"].tokens, 15);
  const exported = Core.exportState(state);
  assert.equal(exported.state.providers[0].apiKey, "");
  assert.equal(exported.state.providers[0].contextTokens, 128000);
  assert.equal(exported.state.providers[0].maxOutputTokens, 8000);
});

test("provider editor and usage UI expose clear English token and protocol help", () => {
  const app = read("app.js");
  for (const pattern of [
    /Input context token limit/,
    /Maximum output tokens/,
    /Oldest history is removed first/,
    /128k or 1m/,
    /Work intensity may request less/,
    /Effective output at/,
    /By protocol/,
    /inputTokens,outputTokens,contextTokens,maxOutputTokens,effectiveMaxOutputTokens/,
    /inputTruncated/
  ]) assert.match(app, pattern);
  assert.match(read("style.css"), /\.token-control-row/);
  assert.match(read("style.css"), /@media \(max-width:520px\)\{\.token-control-row/);
});
