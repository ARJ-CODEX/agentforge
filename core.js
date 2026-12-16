"use strict";
/* AgentForge core logic. Dependency-free, testable, and shared by the web UI. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AgentForgeCore = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  const LIMITS = Object.freeze({
    agents: 100, providers: 50, conversations: 300, messagesPerConversation: 1000,
    memories: 2000, documents: 500, tasks: 1000, workflows: 200, mcpServers: 50,
    activity: 500, mediaJobs: 300, mediaAssets: 300, prompts: 2000, promptHistory: 200, text: 200000, name: 120, importBytes: 10 * 1024 * 1024, mediaBytes: 8 * 1024 * 1024
  });
  const PROVIDER_TYPES = new Set(["demo", "openai-compatible", "ollama"]);
  let counter = 0;
  function id(prefix) {
    counter = (counter + 1) % 1000000;
    const random = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
    return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${random}`;
  }
  function str(value, max = LIMITS.text, fallback = "") {
    return typeof value === "string" ? value.slice(0, max) : fallback;
  }
  function num(value, fallback, min, max) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }
  function bool(value, fallback = false) { return typeof value === "boolean" ? value : fallback; }
  function arr(value, max) { return Array.isArray(value) ? value.slice(0, max) : []; }
  function cleanId(value, prefix, seen) {
    let candidate = typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : id(prefix);
    while (seen.has(candidate)) candidate = id(prefix);
    seen.add(candidate);
    return candidate;
  }
  function validHttpUrl(value, allowPrivateHttp = true) {
    try {
      const url = new URL(str(value, 2048));
      if (url.username || url.password) return "";
      if (url.protocol === "https:") return url.toString().replace(/\/$/, "");
      if (url.protocol !== "http:" || !allowPrivateHttp) return "";
      const host = url.hostname.toLowerCase();
      const privateHost = host === "localhost" || host === "::1" ||
        /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith(".local");
      return privateHost ? url.toString().replace(/\/$/, "") : "";
    } catch { return ""; }
  }
  function normalizeProvider(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const type = PROVIDER_TYPES.has(raw.type) ? raw.type : "demo";
    return {
      id: cleanId(raw.id, "provider", seen),
      name: str(raw.name, LIMITS.name, type === "demo" ? "Demo / Connection Test" : "Provider") || "Provider",
      type,
      baseUrl: type === "demo" ? "" : validHttpUrl(raw.baseUrl),
      model: str(raw.model, 200, type === "ollama" ? "llama3.1" : "gpt-4o-mini"),
      apiKey: str(raw.apiKey, 4096),
      temperature: num(raw.temperature, 0.7, 0, 2),
      maxTokens: Math.round(num(raw.maxTokens, 2048, 64, 32768)),
      timeoutMs: Math.round(num(raw.timeoutMs, 60000, 5000, 300000)),
      imageModel: str(raw.imageModel, 200, "gpt-image-1"),
      audioModel: str(raw.audioModel, 200, "gpt-4o-mini-tts"),
      videoModel: str(raw.videoModel, 200, "")
    };
  }
  function normalizeAgent(raw, seen = new Set(), providerIds = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    return {
      id: cleanId(raw.id, "agent", seen),
      name: str(raw.name, LIMITS.name, "Agent") || "Agent",
      role: str(raw.role, 300, "General assistant"),
      instructions: str(raw.instructions, 20000, "Answer clearly and accurately."),
      providerId: providerIds.has(raw.providerId) ? raw.providerId : "",
      useMemory: bool(raw.useMemory, true),
      useKnowledge: bool(raw.useKnowledge, true),
      useTools: bool(raw.useTools, true),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeMessage(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const role = ["user", "assistant", "system", "tool"].includes(raw.role) ? raw.role : "assistant";
    return {
      id: cleanId(raw.id, "message", seen), role,
      content: str(raw.content, LIMITS.text),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      status: ["complete", "error", "cancelled"].includes(raw.status) ? raw.status : "complete"
    };
  }
  function normalizeConversation(raw, seen = new Set(), agentIds = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const messageIds = new Set();
    return {
      id: cleanId(raw.id, "conversation", seen),
      agentId: agentIds.has(raw.agentId) ? raw.agentId : "",
      title: str(raw.title, 200, "New conversation") || "New conversation",
      messages: arr(raw.messages, LIMITS.messagesPerConversation).map((m) => normalizeMessage(m, messageIds)).filter(Boolean),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeMemory(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const text = str(raw.text, 20000).trim();
    if (!text) return null;
    return {
      id: cleanId(raw.id, "memory", seen), text,
      tags: arr(raw.tags, 20).map((t) => str(t, 60).trim()).filter(Boolean),
      pinned: bool(raw.pinned), createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeDocument(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const text = str(raw.text, LIMITS.text);
    if (!text.trim()) return null;
    return {
      id: cleanId(raw.id, "document", seen),
      title: str(raw.title, 200, "Untitled document") || "Untitled document",
      text, createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeTask(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const title = str(raw.title, 300).trim();
    if (!title) return null;
    return {
      id: cleanId(raw.id, "task", seen), title,
      notes: str(raw.notes, 20000),
      status: ["open", "running", "done", "failed"].includes(raw.status) ? raw.status : "open",
      priority: ["low", "normal", "high"].includes(raw.priority) ? raw.priority : "normal",
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeWorkflow(raw, seen = new Set(), agentIds = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const steps = arr(raw.steps, 50).map((s) => str(s, 5000).trim()).filter(Boolean);
    if (!steps.length) return null;
    return {
      id: cleanId(raw.id, "workflow", seen),
      name: str(raw.name, LIMITS.name, "Workflow") || "Workflow",
      agentId: agentIds.has(raw.agentId) ? raw.agentId : "",
      steps, lastRunAt: num(raw.lastRunAt, 0, 0, 4102444800000),
      lastResult: str(raw.lastResult, LIMITS.text)
    };
  }
  function normalizeMcpServer(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    return {
      id: cleanId(raw.id, "mcp", seen),
      name: str(raw.name, LIMITS.name, "MCP server") || "MCP server",
      url: validHttpUrl(raw.url),
      authHeader: str(raw.authHeader, 4096),
      enabled: bool(raw.enabled, true),
      tools: arr(raw.tools, 200).map((tool) => ({
        name: str(tool && tool.name, 200),
        description: str(tool && tool.description, 2000),
        inputSchema: tool && typeof tool.inputSchema === "object" && !Array.isArray(tool.inputSchema) ? tool.inputSchema : { type: "object" }
      })).filter((tool) => tool.name)
    };
  }

  const MEDIA_KINDS = new Set(["image", "video", "audio", "content"]);
  function validMediaUrl(value) {
    const text = str(value, 12000000);
    if (/^data:(image\/(png|jpeg|webp|gif|svg\+xml)|audio\/(mpeg|wav|ogg|mp4)|video\/(mp4|webm));base64,[A-Za-z0-9+/=]+$/.test(text)) {
      return text.length <= LIMITS.mediaBytes * 1.4 ? text : "";
    }
    return validHttpUrl(text, false);
  }
  function normalizeMediaJob(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const prompt = str(raw.prompt, 20000).trim();
    if (!prompt) return null;
    return {
      id: cleanId(raw.id, "media-job", seen),
      kind: MEDIA_KINDS.has(raw.kind) ? raw.kind : "image",
      prompt,
      negativePrompt: str(raw.negativePrompt, 5000),
      template: str(raw.template, 100, "custom"),
      size: str(raw.size, 40, "1024x1024"),
      aspect: str(raw.aspect, 20, "1:1"),
      duration: Math.round(num(raw.duration, 5, 1, 120)),
      voice: str(raw.voice, 100, "alloy"),
      format: str(raw.format, 30, "png"),
      providerId: str(raw.providerId, 100),
      status: ["queued", "running", "complete", "failed", "cancelled"].includes(raw.status) ? raw.status : "queued",
      progress: Math.round(num(raw.progress, 0, 0, 100)),
      error: str(raw.error, 1000),
      assetId: str(raw.assetId, 100),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeMediaAsset(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const url = validMediaUrl(raw.url);
    const text = str(raw.text, LIMITS.text);
    if (!url && !text) return null;
    return {
      id: cleanId(raw.id, "media-asset", seen),
      kind: MEDIA_KINDS.has(raw.kind) ? raw.kind : "image",
      title: str(raw.title, 200, "Generated media") || "Generated media",
      prompt: str(raw.prompt, 20000),
      url, text,
      mimeType: str(raw.mimeType, 100),
      provider: str(raw.provider, 120),
      model: str(raw.model, 200),
      demo: bool(raw.demo),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000)
    };
  }
  function mediaCapabilities(provider) {
    if (!provider || provider.type === "demo") return { image: "demo", video: "demo", audio: "demo", content: "demo" };
    if (provider.type === "ollama") return { image: "unsupported", video: "unsupported", audio: "unsupported", content: "supported" };
    return {
      image: provider.imageModel ? "supported" : "unsupported",
      video: provider.videoModel ? "supported" : "setup-required",
      audio: provider.audioModel ? "supported" : "unsupported",
      content: "supported"
    };
  }
  function validateMediaResponse(kind, contentType, byteLength) {
    const type = str(contentType, 200).split(";")[0].trim().toLowerCase();
    const allowed = {
      image: ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"],
      audio: ["audio/mpeg", "audio/wav", "audio/x-wav", "audio/ogg", "audio/mp4"],
      video: ["video/mp4", "video/webm"]
    }[kind] || [];
    if (!allowed.includes(type)) throw new Error(`Unsupported ${kind} response type: ${type || "unknown"}.`);
    if (!Number.isFinite(byteLength) || byteLength <= 0 || byteLength > LIMITS.mediaBytes) throw new Error("Generated media is empty or too large.");
    return type;
  }

  function normalizePrompt(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const body = str(raw.body, 50000).trim();
    if (!body) return null;
    return {
      id: cleanId(raw.id, "prompt", seen),
      title: str(raw.title, 200, "Untitled prompt") || "Untitled prompt",
      body,
      category: str(raw.category, 80, "General") || "General",
      tags: arr(raw.tags, 20).map((tag) => str(tag, 60).trim()).filter(Boolean),
      favorite: bool(raw.favorite),
      template: bool(raw.template),
      useCount: Math.round(num(raw.useCount, 0, 0, 1e9)),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000)
    };
  }
  function promptVariables(body) {
    return [...new Set([...String(body || "").matchAll(/\{\{\s*([A-Za-z0-9_-]{1,60})\s*\}\}/g)].map((match) => match[1]))].slice(0, 50);
  }
  function fillPrompt(body, values = {}) {
    return String(body || "").replace(/\{\{\s*([A-Za-z0-9_-]{1,60})\s*\}\}/g, (_match, name) => {
      const value = values[name];
      return typeof value === "string" && value.trim() ? value.trim() : `{{${name}}}`;
    });
  }
  function searchPrompts(prompts, query, category = "", favoritesOnly = false) {
    const q = tokens(query);
    return [...prompts]
      .filter((prompt) => (!category || prompt.category === category) && (!favoritesOnly || prompt.favorite))
      .map((prompt) => ({ prompt, score: q.length ? scoreText(q, `${prompt.title} ${prompt.body} ${prompt.category} ${prompt.tags.join(" ")}`) : 1 }))
      .filter((item) => item.score > 0)
      .sort((a, b) => Number(b.prompt.favorite) - Number(a.prompt.favorite) || b.score - a.score || b.prompt.updatedAt - a.prompt.updatedAt)
      .map((item) => item.prompt);
  }
  function exportPrompts(prompts) {
    const seen = new Set();
    return { app: "AgentForge", type: "prompt-library", version: 1, exportedAt: new Date().toISOString(),
      prompts: arr(prompts, LIMITS.prompts).map((prompt) => normalizePrompt(prompt, seen)).filter(Boolean) };
  }
  function parsePromptImport(text) {
    if (typeof text !== "string" || text.length > LIMITS.importBytes) throw new Error("Prompt import file is too large.");
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("Prompt import file is not valid JSON."); }
    const raw = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.prompts) ? parsed.prompts : null;
    if (!raw) throw new Error("Prompt import file does not contain a prompt list.");
    const seen = new Set();
    return arr(raw, 5000).map((prompt) => normalizePrompt({ ...prompt, id: undefined }, seen)).filter(Boolean).slice(0, LIMITS.prompts);
  }
  function defaultState() {
    const provider = normalizeProvider({ id: "provider-demo", name: "Demo / Connection Test", type: "demo", model: "demo" });
    const agents = [
      { id: "agent-general", name: "General Agent", role: "Planning, writing, and analysis", instructions: "Answer clearly, accurately, and in a structured way. State uncertainty when it matters.", providerId: provider.id },
      { id: "agent-research", name: "Research Agent", role: "Research and evidence review", instructions: "Separate facts from assumptions. Compare sources and explain confidence.", providerId: provider.id },
      { id: "agent-code", name: "Code Agent", role: "Software design and debugging", instructions: "Give correct, testable code. Explain risks, edge cases, and verification steps.", providerId: provider.id },
      { id: "agent-writer", name: "Writing Agent", role: "Clear professional writing", instructions: "Write serious, clear, factual text. Avoid exaggeration.", providerId: provider.id }
    ].map((a) => normalizeAgent(a, new Set(), new Set([provider.id])));
    return {
      version: 1, providers: [provider], agents,
      conversations: [], memories: [], documents: [], tasks: [], workflows: [], mcpServers: [], mediaJobs: [], mediaAssets: [], prompts: [], promptHistory: [],
      activity: [], settings: { activeAgentId: agents[0].id, activeConversationId: "", theme: "dark", requireToolApproval: true },
      usage: { requests: 0, estimatedTokens: 0, toolCalls: 0 }
    };
  }
  function normalizeState(raw) {
    const fallback = defaultState();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
    const providerIds = new Set();
    let providers = arr(raw.providers, LIMITS.providers).map((p) => normalizeProvider(p, providerIds)).filter(Boolean);
    if (!providers.length) providers = fallback.providers;
    const providerSet = new Set(providers.map((p) => p.id));
    const agentIds = new Set();
    let agents = arr(raw.agents, LIMITS.agents).map((a) => normalizeAgent(a, agentIds, providerSet)).filter(Boolean);
    if (!agents.length) agents = fallback.agents;
    for (const agent of agents) if (!providerSet.has(agent.providerId)) agent.providerId = providers[0].id;
    const agentSet = new Set(agents.map((a) => a.id));
    const seen = () => new Set();
    const conversations = arr(raw.conversations, LIMITS.conversations).map((c) => normalizeConversation(c, seen(), agentSet)).filter(Boolean);
    for (const c of conversations) if (!agentSet.has(c.agentId)) c.agentId = agents[0].id;
    const settings = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
    return {
      version: 1, providers, agents, conversations,
      memories: arr(raw.memories, LIMITS.memories).map((m) => normalizeMemory(m, seen())).filter(Boolean),
      documents: arr(raw.documents, LIMITS.documents).map((d) => normalizeDocument(d, seen())).filter(Boolean),
      tasks: arr(raw.tasks, LIMITS.tasks).map((t) => normalizeTask(t, seen())).filter(Boolean),
      workflows: arr(raw.workflows, LIMITS.workflows).map((w) => normalizeWorkflow(w, seen(), agentSet)).filter(Boolean),
      mcpServers: arr(raw.mcpServers, LIMITS.mcpServers).map((s) => normalizeMcpServer(s, seen())).filter(Boolean),
      mediaJobs: arr(raw.mediaJobs, 5000).map((j) => normalizeMediaJob(j, seen())).filter(Boolean).slice(0, LIMITS.mediaJobs),
      mediaAssets: arr(raw.mediaAssets, 5000).map((a) => normalizeMediaAsset(a, seen())).filter(Boolean).slice(0, LIMITS.mediaAssets),
      prompts: arr(raw.prompts, 5000).map((prompt) => normalizePrompt(prompt, seen())).filter(Boolean).slice(0, LIMITS.prompts),
      promptHistory: arr(raw.promptHistory, LIMITS.promptHistory).map((item) => item && typeof item === "object" ? { id: cleanId(item.id, "prompt-use", seen()), promptId: str(item.promptId, 100), title: str(item.title, 200), target: str(item.target, 40), createdAt: num(item.createdAt, Date.now(), 0, 4102444800000) } : null).filter(Boolean),
      activity: arr(raw.activity, LIMITS.activity).map((a) => a && typeof a === "object" ? {
        id: cleanId(a.id, "activity", seen()), type: str(a.type, 60, "info"),
        message: str(a.message, 1000), createdAt: num(a.createdAt, Date.now(), 0, 4102444800000)
      } : null).filter(Boolean),
      settings: {
        activeAgentId: agentSet.has(settings.activeAgentId) ? settings.activeAgentId : agents[0].id,
        activeConversationId: conversations.some((c) => c.id === settings.activeConversationId) ? settings.activeConversationId : "",
        theme: settings.theme === "light" ? "light" : "dark",
        requireToolApproval: bool(settings.requireToolApproval, true)
      },
      usage: {
        requests: Math.round(num(raw.usage && raw.usage.requests, 0, 0, 1e9)),
        estimatedTokens: Math.round(num(raw.usage && raw.usage.estimatedTokens, 0, 0, 1e12)),
        toolCalls: Math.round(num(raw.usage && raw.usage.toolCalls, 0, 0, 1e9))
      }
    };
  }
  function exportState(state) {
    const clean = normalizeState(state);
    for (const provider of clean.providers) provider.apiKey = "";
    for (const server of clean.mcpServers) server.authHeader = "";
    return { app: "AgentForge", exportedAt: new Date().toISOString(), version: 1, state: clean };
  }
  function parseImport(text) {
    if (typeof text !== "string" || text.length > LIMITS.importBytes) throw new Error("Import file is too large.");
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("Import file is not valid JSON."); }
    const raw = parsed && parsed.app === "AgentForge" && parsed.state ? parsed.state : parsed;
    const state = normalizeState(raw);
    for (const provider of state.providers) provider.apiKey = "";
    for (const server of state.mcpServers) server.authHeader = "";
    return state;
  }
  function tokens(text) {
    return String(text || "").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  }
  function scoreText(queryTokens, text) {
    if (!queryTokens.length) return 0;
    const words = tokens(text);
    if (!words.length) return 0;
    const counts = new Map();
    for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
    let score = 0;
    for (const token of new Set(queryTokens)) score += Math.min(5, counts.get(token) || 0);
    return score / Math.sqrt(words.length);
  }
  function searchMemories(memories, query, limit = 5) {
    const q = tokens(query);
    return [...memories].map((memory) => ({ memory, score: scoreText(q, `${memory.text} ${memory.tags.join(" ")}`) + (memory.pinned ? 0.25 : 0) }))
      .filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((item) => item.memory);
  }
  function chunkText(text, size = 1200, overlap = 150) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    const chunks = [];
    for (let start = 0; start < clean.length && chunks.length < 500; start += Math.max(1, size - overlap)) {
      chunks.push(clean.slice(start, start + size));
      if (start + size >= clean.length) break;
    }
    return chunks;
  }
  function searchDocuments(documents, query, limit = 5) {
    const q = tokens(query);
    const results = [];
    for (const document of documents) {
      for (const chunk of chunkText(document.text)) {
        const score = scoreText(q, `${document.title} ${chunk}`);
        if (score > 0) results.push({ documentId: document.id, title: document.title, chunk, score });
      }
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }
  /* Safe arithmetic evaluator: numbers, + - * / % ^, parentheses, common functions. */
  function calculate(expression) {
    const source = String(expression || "").trim();
    if (!source || source.length > 500 || !/^[0-9+\-*/%^().,\s_a-z]+$/i.test(source)) throw new Error("Unsupported calculation.");
    let pos = 0;
    const functions = { sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, round: Math.round, floor: Math.floor, ceil: Math.ceil };
    const constants = { pi: Math.PI, e: Math.E };
    function skip() { while (source[pos] === " ") pos++; }
    function parseExpression() {
      let value = parseTerm();
      for (;;) { skip(); if (source[pos] === "+") { pos++; value += parseTerm(); } else if (source[pos] === "-") { pos++; value -= parseTerm(); } else return value; }
    }
    function parseTerm() {
      let value = parsePower();
      for (;;) { skip(); if (source[pos] === "*") { pos++; value *= parsePower(); } else if (source[pos] === "/") { pos++; value /= parsePower(); } else if (source[pos] === "%") { pos++; value %= parsePower(); } else return value; }
    }
    function parsePower() {
      const base = parseUnary();
      skip();
      if (source[pos] === "^") { pos++; return Math.pow(base, parsePower()); }
      return base;
    }
    function parseUnary() {
      skip();
      if (source[pos] === "+") { pos++; return parseUnary(); }
      if (source[pos] === "-") { pos++; return -parseUnary(); }
      return parsePrimary();
    }
    function parsePrimary() {
      skip();
      if (source[pos] === "(") { pos++; const value = parseExpression(); skip(); if (source[pos++] !== ")") throw new Error("Missing closing parenthesis."); return value; }
      const number = /^[0-9]*\.?[0-9]+/.exec(source.slice(pos));
      if (number) { pos += number[0].length; return Number(number[0]); }
      const name = /^[a-z_]+/i.exec(source.slice(pos));
      if (name) {
        const key = name[0].toLowerCase(); pos += name[0].length;
        if (key in constants) return constants[key];
        if (!(key in functions)) throw new Error(`Unknown function: ${key}`);
        skip(); if (source[pos++] !== "(") throw new Error("Function requires parentheses.");
        const value = parseExpression(); skip(); if (source[pos++] !== ")") throw new Error("Missing closing parenthesis.");
        return functions[key](value);
      }
      throw new Error("Invalid calculation.");
    }
    const result = parseExpression();
    skip();
    if (pos !== source.length || !Number.isFinite(result)) throw new Error("Invalid calculation result.");
    return result;
  }
  function transformText(text, mode) {
    const value = str(text, LIMITS.text);
    switch (mode) {
      case "uppercase": return value.toUpperCase();
      case "lowercase": return value.toLowerCase();
      case "title": return value.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase());
      case "trim-lines": return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join("\n");
      case "word-count": return `${tokens(value).length} words, ${value.length} characters`;
      default: throw new Error("Unknown text transform.");
    }
  }
  function parseSse(text) {
    const events = [];
    for (const block of String(text || "").split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
      if (!data || data === "[DONE]") continue;
      try { events.push(JSON.parse(data)); } catch { /* Ignore malformed events. */ }
    }
    return events;
  }
  function validateJsonRpc(message, expectedId) {
    if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") throw new Error("Invalid JSON-RPC response.");
    if (expectedId !== undefined && message.id !== expectedId) throw new Error("JSON-RPC response id mismatch.");
    if (message.error) throw new Error(str(message.error.message, 1000, "MCP server error."));
    return message.result;
  }
  class McpClient {
    constructor(server, options = {}) {
      this.server = normalizeMcpServer(server) || { url: "", authHeader: "" };
      this.fetchImpl = options.fetchImpl || (typeof fetch !== "undefined" ? fetch.bind(globalThis) : null);
      this.timeoutMs = num(options.timeoutMs, 30000, 1000, 300000);
      this.nextId = 1;
      this.sessionId = "";
      this.controller = null;
      this.closed = false;
    }
    close() {
      this.closed = true;
      if (this.controller) this.controller.abort();
      this.controller = null;
      this.sessionId = "";
    }
    async request(method, params, signal) {
      if (this.closed) throw new Error("MCP client is closed.");
      if (!this.server.url) throw new Error("MCP server URL must use HTTPS, or HTTP on localhost/private network.");
      if (!this.fetchImpl) throw new Error("Fetch is unavailable.");
      const requestId = method.startsWith("notifications/") ? undefined : this.nextId++;
      const controller = new AbortController();
      this.controller = controller;
      const timer = setTimeout(() => controller.abort(new Error("MCP request timed out.")), this.timeoutMs);
      const onAbort = () => controller.abort(signal.reason);
      if (signal) {
        if (signal.aborted) controller.abort(signal.reason);
        else signal.addEventListener("abort", onAbort, { once: true });
      }
      try {
        const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
        if (this.server.authHeader) headers.Authorization = this.server.authHeader;
        if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
        const response = await this.fetchImpl(this.server.url, {
          method: "POST", headers, signal: controller.signal,
          body: JSON.stringify({ jsonrpc: "2.0", ...(requestId === undefined ? {} : { id: requestId }), method, params: params || {} })
        });
        const session = response.headers && response.headers.get ? response.headers.get("mcp-session-id") : "";
        if (session) this.sessionId = str(session, 500);
        const text = await response.text();
        if (text.length > 5 * 1024 * 1024) throw new Error("MCP response is too large.");
        if (!response.ok) throw new Error(`MCP server returned HTTP ${response.status}.`);
        if (requestId === undefined) return null;
        const contentType = response.headers && response.headers.get ? response.headers.get("content-type") || "" : "";
        if (contentType.includes("text/event-stream")) {
          const events = parseSse(text);
          const match = events.find((event) => event.id === requestId) || events[events.length - 1];
          return validateJsonRpc(match, requestId);
        }
        let parsed;
        try { parsed = JSON.parse(text); } catch { throw new Error("MCP server returned invalid JSON."); }
        return validateJsonRpc(parsed, requestId);
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
        if (this.controller === controller) this.controller = null;
      }
    }
    async initialize(signal) {
      const result = await this.request("initialize", {
        protocolVersion: "2025-03-26", capabilities: {},
        clientInfo: { name: "AgentForge", version: "1.0.0" }
      }, signal);
      await this.request("notifications/initialized", {}, signal).catch(() => null);
      return result;
    }
    async listTools(signal) {
      const result = await this.request("tools/list", {}, signal);
      const tools = result && Array.isArray(result.tools) ? result.tools : [];
      return normalizeMcpServer({ ...this.server, tools }).tools;
    }
    async callTool(name, args, signal) {
      if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(String(name || ""))) throw new Error("Invalid MCP tool name.");
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("MCP tool arguments must be a JSON object.");
      return this.request("tools/call", { name, arguments: args }, signal);
    }
  }
  function estimateTokens(text) { return Math.ceil(String(text || "").length / 4); }
  function demoReply(prompt, context = {}) {
    const text = str(prompt, 20000).trim();
    const calc = /(?:calculate|compute|what is)\s+([0-9+\-*/%^().,\s_a-z]+)\??$/i.exec(text);
    if (calc) {
      try { return `Result: ${calculate(calc[1])}`; } catch { /* Continue with general reply. */ }
    }
    if (/\b(time|date|today)\b/i.test(text)) return `Current local date and time: ${new Date().toLocaleString("en-GB")}.`;
    const memory = context.memories && context.memories.length ? `\n\nRelevant memory:\n${context.memories.map((m) => `- ${m.text}`).join("\n")}` : "";
    const docs = context.documents && context.documents.length ? `\n\nRelevant knowledge:\n${context.documents.map((d) => `- ${d.title}: ${d.chunk.slice(0, 500)}`).join("\n")}` : "";
    return `Offline Demo response\n\nI received your request: "${text.slice(0, 500)}"\n\nConnect an OpenAI-compatible provider or a local Ollama server in Settings for model-generated answers. Memory, knowledge search, tasks, workflows, built-in tools, and MCP tools remain available without an account.${memory}${docs}`;
  }
  return {
    LIMITS, id, str, num, validHttpUrl, normalizeProvider, normalizeAgent, normalizeState,
    defaultState, exportState, parseImport, tokens, searchMemories, chunkText, searchDocuments,
    calculate, transformText, parseSse, validateJsonRpc, McpClient, estimateTokens, demoReply,
    validMediaUrl, normalizeMediaJob, normalizeMediaAsset, mediaCapabilities, validateMediaResponse,
    normalizePrompt, promptVariables, fillPrompt, searchPrompts, exportPrompts, parsePromptImport
  };
});
