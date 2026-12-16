import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

test("default state is complete and valid", () => {
  const state = Core.defaultState();
  assert.equal(state.providers[0].type, "demo");
  assert.equal(state.agents.length, 4);
  assert.equal(state.settings.requireToolApproval, true);
});

test("hostile stored state is normalized and capped", () => {
  const state = Core.normalizeState({
    providers: [{ id: "x", name: "<script>", type: "evil", baseUrl: "javascript:alert(1)", apiKey: 42 }],
    agents: Array.from({ length: 500 }, (_, i) => ({ id: "same", name: `A${i}`, providerId: "missing" })),
    conversations: [{ id: "c", agentId: "missing", messages: [{ role: "evil", content: "<img onerror=alert(1)>" }] }],
    memories: [{ text: "ok" }, { text: "" }, null],
    documents: [{ title: "Doc", text: "hello" }],
    mcpServers: [{ name: "Bad", url: "http://example.com/mcp", authHeader: "secret" }],
    usage: { requests: -5, estimatedTokens: "no", toolCalls: 2.8 }
  });
  assert.equal(state.providers[0].type, "demo");
  assert.equal(state.agents.length, Core.LIMITS.agents);
  assert.equal(new Set(state.agents.map((a) => a.id)).size, state.agents.length);
  assert.equal(state.conversations[0].messages[0].role, "assistant");
  assert.equal(state.memories.length, 1);
  assert.equal(state.mcpServers[0].url, "");
  assert.equal(state.usage.requests, 0);
});

test("export and import never carry secrets", () => {
  const state = Core.defaultState();
  state.providers.push({ id: "p", name: "Remote", type: "openai-compatible", baseUrl: "https://example.com/v1", model: "m", apiKey: "secret-key" });
  state.mcpServers.push({ id: "m", name: "MCP", url: "https://example.com/mcp", authHeader: "Bearer secret", enabled: true, tools: [] });
  const exported = JSON.stringify(Core.exportState(state));
  assert.doesNotMatch(exported, /secret-key|Bearer secret/);
  const imported = Core.parseImport(exported);
  assert.equal(imported.providers.at(-1).apiKey, "");
  assert.equal(imported.mcpServers[0].authHeader, "");
});

test("import rejects invalid and oversized data", () => {
  assert.throws(() => Core.parseImport("not json"), /not valid JSON/);
  assert.throws(() => Core.parseImport("x".repeat(Core.LIMITS.importBytes + 1)), /too large/);
});

test("URL policy allows HTTPS and private HTTP only", () => {
  assert.equal(Core.validHttpUrl("https://example.com/mcp"), "https://example.com/mcp");
  assert.equal(Core.validHttpUrl("http://localhost:11434"), "http://localhost:11434");
  assert.equal(Core.validHttpUrl("http://192.168.1.20:8080/mcp"), "http://192.168.1.20:8080/mcp");
  assert.equal(Core.validHttpUrl("http://example.com/mcp"), "");
  assert.equal(Core.validHttpUrl("https://user:pass@example.com/mcp"), "");
  assert.equal(Core.validHttpUrl("javascript:alert(1)"), "");
});

test("calculator is safe and accurate", () => {
  assert.equal(Core.calculate("2 + 3 * 4"), 14);
  assert.equal(Core.calculate("sqrt(144) + 2^3"), 20);
  assert.ok(Math.abs(Core.calculate("pi * 2") - Math.PI * 2) < 1e-12);
  assert.throws(() => Core.calculate("process.exit()"), /Unknown function|Invalid/);
  assert.throws(() => Core.calculate("1/0"), /Invalid/);
  assert.throws(() => Core.calculate("2; alert(1)"), /Unsupported/);
});

test("memory and document search rank relevant content", () => {
  const memories = [
    { id: "1", text: "The launch date is Friday", tags: ["project"], pinned: false },
    { id: "2", text: "Favorite color is gold", tags: [], pinned: true }
  ];
  assert.equal(Core.searchMemories(memories, "project launch")[0].id, "1");
  const docs = [{ id: "d", title: "Guide", text: "MCP tools require approval. ".repeat(100) }];
  const results = Core.searchDocuments(docs, "MCP approval");
  assert.ok(results.length > 0);
  assert.equal(results[0].title, "Guide");
});

test("text transforms and demo provider work offline", () => {
  assert.equal(Core.transformText("hello world", "uppercase"), "HELLO WORLD");
  assert.match(Core.transformText("hello world", "word-count"), /2 words/);
  assert.match(Core.demoReply("calculate 6*7"), /42/);
  assert.match(Core.demoReply("hello"), /Offline Demo/);
});

test("SSE parser ignores malformed events", () => {
  const events = Core.parseSse('data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\ndata: broken\n\ndata: [DONE]\n\n');
  assert.equal(events.length, 1);
  assert.equal(events[0].result.ok, true);
});

function mockResponse({ body, contentType = "application/json", status = 200, headers = {} }) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get(name) { return headers[name.toLowerCase()] || (name.toLowerCase() === "content-type" ? contentType : ""); } },
    async text() { return typeof body === "string" ? body : JSON.stringify(body); }
  };
}

test("MCP client initializes, lists tools, calls tool, sends auth and session", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const request = JSON.parse(options.body);
    calls.push({ url, options, request });
    if (request.method === "initialize") {
      return mockResponse({ body: { jsonrpc: "2.0", id: request.id, result: { protocolVersion: "2025-03-26" } }, headers: { "mcp-session-id": "session-1" } });
    }
    if (request.method === "notifications/initialized") return mockResponse({ body: "", status: 202 });
    if (request.method === "tools/list") {
      return mockResponse({ body: { jsonrpc: "2.0", id: request.id, result: { tools: [{ name: "echo", description: "Echo", inputSchema: { type: "object" } }] } } });
    }
    return mockResponse({ body: { jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text: "ok" }] } } });
  };
  const client = new Core.McpClient({ name: "Test", url: "https://example.com/mcp", authHeader: "Bearer token" }, { fetchImpl });
  await client.initialize();
  const tools = await client.listTools();
  const result = await client.callTool("echo", { text: "hi" });
  assert.equal(tools[0].name, "echo");
  assert.equal(result.content[0].text, "ok");
  assert.equal(calls[0].options.headers.Authorization, "Bearer token");
  assert.equal(calls[2].options.headers["Mcp-Session-Id"], "session-1");
  client.close();
  await assert.rejects(() => client.listTools(), /closed/);
});

test("MCP client parses SSE tool responses", async () => {
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    return mockResponse({
      contentType: "text/event-stream",
      body: `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { tools: [] } })}\n\n`
    });
  };
  const client = new Core.McpClient({ name: "SSE", url: "https://example.com/mcp" }, { fetchImpl });
  assert.deepEqual(await client.listTools(), []);
  client.close();
});

test("MCP cancellation aborts in-flight request and cleanup closes client", async () => {
  let aborted = false;
  const fetchImpl = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => { aborted = true; reject(options.signal.reason || new Error("aborted")); }, { once: true });
  });
  const client = new Core.McpClient({ name: "Slow", url: "https://example.com/mcp" }, { fetchImpl, timeoutMs: 60000 });
  const controller = new AbortController();
  const pending = client.listTools(controller.signal);
  controller.abort(new Error("cancelled"));
  await assert.rejects(pending, /cancelled/);
  assert.equal(aborted, true);
  client.close();
  assert.equal(client.controller, null);
});

test("MCP rejects unsafe URLs and invalid tool arguments", async () => {
  const client = new Core.McpClient({ name: "Bad", url: "http://example.com/mcp" }, { fetchImpl: async () => mockResponse({ body: {} }) });
  await assert.rejects(() => client.listTools(), /HTTPS/);
  await assert.rejects(() => client.callTool("bad tool", {}), /Invalid MCP tool name/);
  await assert.rejects(() => client.callTool("echo", []), /JSON object/);
});

test("large data stress remains bounded and searchable", () => {
  const started = performance.now();
  const raw = {
    memories: Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, text: `Memory ${i} project launch detail ${"word ".repeat(20)}`, tags: ["stress"] })),
    documents: Array.from({ length: 200 }, (_, i) => ({ id: `d${i}`, title: `Doc ${i}`, text: `Agent workflow knowledge ${i} `.repeat(500) })),
    conversations: Array.from({ length: 400 }, (_, i) => ({
      id: `c${i}`, title: `Chat ${i}`,
      messages: Array.from({ length: 100 }, (_, j) => ({ id: `m${j}`, role: "user", content: "hello ".repeat(100) }))
    }))
  };
  const state = Core.normalizeState(raw);
  assert.equal(state.memories.length, Core.LIMITS.memories);
  assert.equal(state.documents.length, 200);
  assert.equal(state.conversations.length, Core.LIMITS.conversations);
  assert.ok(Core.searchMemories(state.memories, "project launch", 5).length > 0);
  assert.ok(Core.searchDocuments(state.documents, "agent workflow", 5).length > 0);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 5000, `stress test took ${elapsed}ms`);
});

test("UI is XSS-safe, English, FORGE-only, and has navigation cleanup", () => {
  const app = read("app.js");
  const html = read("index.html");
  assert.doesNotMatch(app, /\.innerHTML\s*=/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html + app, /ARJO|ChatGPT|Gemini|Claude/);
  assert.match(app, /pagehide/);
  assert.match(app, /cancelActiveRun/);
  assert.match(app, /Escape/);
  assert.match(app, /popstate/);
  assert.match(app, /Unsaved changes/);
});

test("license, manifest, service worker, and icon declarations are correct", () => {
  assert.match(read("LICENSE"), /A\.R\.J Proprietary License/);
  assert.match(read("LICENSE"), /All rights reserved/);
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "AgentForge");
  assert.deepEqual(manifest.icons.map((icon) => icon.sizes), ["192x192", "512x512", "512x512", "180x180"]);
  assert.match(read("sw.js"), /agentforge-v1/);
  const svg = read("icon.svg");
  assert.match(svg, /id="frame-fill"/);
  assert.doesNotMatch(svg, /<rect[^>]+width="512"[^>]+height="512"/);
  for (const file of ["icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.ico"]) {
    assert.ok(fs.statSync(path.join(root, file)).size > 1000, file);
  }
});

test("desktop shell is secure and cleans up child processes", () => {
  const main = read("desktop/main.js");
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /will-navigate/);
  assert.match(main, /requestSingleInstanceLock/);
  assert.match(main, /stopChildProcesses/);
  assert.match(main, /SIGTERM/);
  assert.match(main, /SIGKILL/);
  const pkg = JSON.parse(read("desktop/package.json"));
  assert.equal(pkg.build.win.target[0].target, "nsis");
  assert.equal(pkg.build.win.target[1].target, "portable");
});

test("Android and Windows workflows are present without invented secrets", () => {
  const android = read(".github/workflows/android.yml");
  const windows = read(".github/workflows/windows.yml");
  assert.match(android, /assembleDebug/);
  assert.match(windows, /windows-latest/);
  assert.match(windows, /dist:win/);
  assert.doesNotMatch(android + windows, /secrets\./);
});

test("bundle budget stays small", () => {
  const files = ["index.html", "style.css", "core.js", "app.js"];
  const total = files.reduce((sum, file) => sum + fs.statSync(path.join(root, file)).size, 0);
  assert.ok(total < 180000, `core bundle is ${total} bytes`);
});

test("media capabilities are honest by provider", () => {
  assert.deepEqual(Core.mediaCapabilities({ type: "demo" }), { image: "demo", video: "demo", audio: "demo", content: "demo" });
  assert.equal(Core.mediaCapabilities({ type: "ollama" }).image, "unsupported");
  assert.equal(Core.mediaCapabilities({ type: "openai-compatible", imageModel: "img", audioModel: "tts", videoModel: "" }).video, "setup-required");
  assert.equal(Core.mediaCapabilities({ type: "openai-compatible", imageModel: "img", audioModel: "tts", videoModel: "vid" }).video, "supported");
});

test("media jobs and assets reject hostile URLs and bound galleries", () => {
  const state = Core.normalizeState({
    mediaJobs: Array.from({ length: 1000 }, (_, i) => ({ id: `j${i}`, kind: "image", prompt: `Prompt ${i}`, status: "evil", progress: 999 })),
    mediaAssets: [
      { kind: "image", title: "Bad", url: "javascript:alert(1)" },
      { kind: "image", title: "Bad data", url: "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==" },
      ...Array.from({ length: 1000 }, (_, i) => ({ id: `a${i}`, kind: "content", title: `Asset ${i}`, text: "hello" }))
    ]
  });
  assert.equal(state.mediaJobs.length, Core.LIMITS.mediaJobs);
  assert.equal(state.mediaJobs[0].status, "queued");
  assert.equal(state.mediaJobs[0].progress, 100);
  assert.equal(state.mediaAssets.length, Core.LIMITS.mediaAssets);
  assert.equal(state.mediaAssets.some((asset) => asset.title.startsWith("Bad")), false);
});

test("media response validation rejects wrong types and oversized files", () => {
  assert.equal(Core.validateMediaResponse("image", "image/png; charset=binary", 100), "image/png");
  assert.throws(() => Core.validateMediaResponse("image", "text/html", 100), /Unsupported/);
  assert.throws(() => Core.validateMediaResponse("video", "video/mp4", Core.LIMITS.mediaBytes + 1), /too large/);
  assert.throws(() => Core.validateMediaResponse("audio", "audio/mpeg", 0), /empty/);
});

test("Create studio has queue lifecycle, cancellation, retry, gallery, and cleanup", () => {
  const app = read("app.js");
  assert.match(app, /renderCreate/);
  assert.match(app, /processMediaQueue/);
  assert.match(app, /cancelMediaRun/);
  assert.match(app, /Retry/);
  assert.match(app, /Gallery \/ library/);
  assert.match(app, /Demo test media/);
  assert.match(app, /objectUrls/);
  assert.match(app, /images\/generations/);
  assert.match(app, /audio\/speech/);
  assert.match(app, /videos\/generations/);
});

test("prompt variables, filling, search, favorites, and categories work", () => {
  assert.deepEqual(Core.promptVariables("Hi {{name}}, explain {{topic}} to {{name}}"), ["name", "topic"]);
  assert.equal(Core.fillPrompt("Hi {{name}}", { name: "A.R.J" }), "Hi A.R.J");
  assert.equal(Core.fillPrompt("Hi {{name}}", {}), "Hi {{name}}");
  const prompts = [
    { id: "1", title: "Code review", body: "Review code", category: "Code", tags: ["debug"], favorite: false, updatedAt: 1 },
    { id: "2", title: "Favorite code", body: "Review code carefully", category: "Code", tags: ["review"], favorite: true, updatedAt: 2 },
    { id: "3", title: "Poem", body: "Write a poem", category: "Content", tags: [], favorite: true, updatedAt: 3 }
  ].map((prompt) => Core.normalizePrompt(prompt));
  assert.equal(Core.searchPrompts(prompts, "code review", "Code", false)[0].id, "2");
  assert.deepEqual(Core.searchPrompts(prompts, "", "", true).map((p) => p.id), ["3", "2"]);
});

test("prompt import is hostile-safe and large libraries stay bounded", () => {
  const imported = Core.parsePromptImport(JSON.stringify({
    prompts: [
      { id: "same", title: "<script>", body: "Safe text {{x}}", category: "Test", tags: ["x"] },
      { id: "same", title: "Second", body: "More text" },
      { title: "Empty", body: "" },
      null,
      ...Array.from({ length: 5000 }, (_, i) => ({ title: `Prompt ${i}`, body: `Body ${i} searchable` }))
    ]
  }));
  assert.equal(imported.length, Core.LIMITS.prompts);
  assert.equal(new Set(imported.map((p) => p.id)).size, imported.length);
  assert.throws(() => Core.parsePromptImport("not json"), /not valid JSON/);
  assert.throws(() => Core.parsePromptImport("{}"), /does not contain/);
  const started = performance.now();
  const results = Core.searchPrompts(imported, "searchable prompt", "", false);
  assert.ok(results.length > 0);
  assert.ok(performance.now() - started < 2000);
});

test("prompt library UI has CRUD, templates, history, import/export, autosave, and one-tap use", () => {
  const app = read("app.js");
  for (const text of ["renderPrompts", "PROMPT_TEMPLATES", "Use in chat", "Use in Create", "Use as agent instructions", "Export prompts", "Import prompts", "Recent prompt use", "Draft autosaves", "promptHistory"]) {
    assert.match(app, new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(app, /Demo \/ connection test/);
});
