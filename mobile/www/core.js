"use strict";
/* AgentForge core logic. Dependency-free, testable, and shared by the web UI. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AgentForgeCore = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  const LIMITS = Object.freeze({
    agents: 100, providers: 50, conversations: 300, conversationFolders: 100, messagesPerConversation: 1000, attachmentsPerMessage: 10, attachmentBytes: 10485760, attachmentTextChars: 60000, attachmentImageChars: 1600000,
    memories: 2000, documents: 500, tasks: 1000, workflows: 200, schedules: 200, mcpServers: 50,
    activity: 500, mediaJobs: 300, mediaAssets: 300, prompts: 2000, promptHistory: 200, text: 200000, name: 120, importBytes: 10 * 1024 * 1024, mediaBytes: 8 * 1024 * 1024,
    skills: 100, codeProjects: 30, codeFilesPerProject: 1000, codeFileChars: 524288, codeProjectChars: 4194304, codeOpenTabs: 30, codeCheckpoints: 20, codeSnippets: 500, codeLog: 200
  });
  const PROVIDER_TYPES = new Set(["demo", "openai-compatible", "ollama"]);
  const API_PROTOCOLS = Object.freeze([
    { id: "openai-chat-completions", label: "OpenAI Chat Completions", adapter: "openai-chat", help: "Official OpenAI Chat Completions endpoint (/chat/completions)." },
    { id: "openai-responses", label: "OpenAI Responses", adapter: "openai-responses", help: "Official OpenAI Responses endpoint (/responses)." },
    { id: "anthropic-messages", label: "Anthropic Messages", adapter: "anthropic-messages", help: "Anthropic Messages endpoint (/messages) with content blocks and tool results." },
    { id: "google-generative-ai", label: "Google Generative AI", adapter: "gemini-generate-content", help: "Google Generative AI generateContent / streamGenerateContent endpoints." },
    { id: "openai-compatible", label: "OpenAI Compatible", adapter: "openai-compatible", help: "Third-party or gateway endpoint that follows the OpenAI-compatible chat shape." },
    { id: "ollama", label: "Ollama", adapter: "ollama", help: "Native Ollama chat endpoint (/api/chat), usually on localhost or a private network." }
  ]);
  const TOKEN_LIMITS = Object.freeze({
    input: Object.freeze({ defaultValue: 128000, min: 1024, max: 10000000, presets: Object.freeze([8000, 32000, 128000, 200000, 1000000, 2000000]) }),
    output: Object.freeze({ defaultValue: 2048, min: 64, max: 1000000, presets: Object.freeze([1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000]) })
  });
  const PROTOCOL_ALIASES = Object.freeze({
    "openai-chat": "openai-chat-completions", "chat-completions": "openai-chat-completions", "openai_chat_completions": "openai-chat-completions",
    responses: "openai-responses", "openai_responses": "openai-responses",
    anthropic: "anthropic-messages", messages: "anthropic-messages",
    google: "google-generative-ai", gemini: "google-generative-ai", "gemini-generate-content": "google-generative-ai", "google-gemini": "google-generative-ai",
    compatible: "openai-compatible", "custom-openai": "openai-compatible"
  });
  const ADAPTER_PROTOCOLS = Object.freeze({
    "openai-chat": "openai-chat-completions", "openai-responses": "openai-responses", "anthropic-messages": "anthropic-messages",
    "gemini-generate-content": "google-generative-ai", "openai-compatible": "openai-compatible", ollama: "ollama",
    "azure-openai": "openai-chat-completions", "cohere-chat": "openai-compatible", "bedrock-converse": "openai-compatible"
  });
  function normalizeProtocol(value, fallback = "openai-compatible") {
    const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (API_PROTOCOLS.some((item) => item.id === raw)) return raw;
    return PROTOCOL_ALIASES[raw] || fallback;
  }
  function protocolInfo(value) {
    const id = normalizeProtocol(value);
    return API_PROTOCOLS.find((item) => item.id === id) || API_PROTOCOLS[4];
  }
  function parseTokenLimitInput(value, kind = "input") {
    const limits = TOKEN_LIMITS[kind] || TOKEN_LIMITS.input;
    let parsed = NaN;
    if (typeof value === "number") parsed = value;
    else if (typeof value === "string") {
      const text = value.trim().toLowerCase().replace(/[,_\s]/g, "");
      const match = /^(\d+(?:\.\d+)?)(k|m)?$/.exec(text);
      if (match) parsed = Number(match[1]) * (match[2] === "k" ? 1000 : match[2] === "m" ? 1000000 : 1);
    }
    if (!Number.isFinite(parsed)) return { ok: false, value: limits.defaultValue, error: `Enter a whole number, or a shorthand such as 128k or 1m.` };
    const rounded = Math.round(parsed);
    if (rounded < limits.min || rounded > limits.max) return { ok: false, value: rounded, error: `Enter between ${limits.min.toLocaleString("en-US")} and ${limits.max.toLocaleString("en-US")} tokens.` };
    return { ok: true, value: rounded, error: "" };
  }
  function tokenLimitValue(value, kind = "input", fallback) {
    const limits = TOKEN_LIMITS[kind] || TOKEN_LIMITS.input;
    const parsed = parseTokenLimitInput(value, kind);
    if (parsed.ok) return parsed.value;
    const fallbackParsed = parseTokenLimitInput(fallback, kind);
    if (fallbackParsed.ok) return fallbackParsed.value;
    if (Number.isFinite(parsed.value)) return Math.min(limits.max, Math.max(limits.min, parsed.value));
    return limits.defaultValue;
  }
  function formatTokenLimit(value) {
    const n = Math.round(Number(value) || 0);
    if (n >= 1000000 && n % 100000 === 0) return `${(n / 1000000).toString().replace(/\.0$/, "")}m (${n.toLocaleString("en-US")})`;
    if (n >= 1000 && n % 1000 === 0) return `${n / 1000}k (${n.toLocaleString("en-US")})`;
    return n.toLocaleString("en-US");
  }
  const PROVIDER_PRESETS = Object.freeze([{"id":"openai","label":"OpenAI","adapter":"openai-chat","protocol":"openai-chat-completions","defaultBaseUrl":"https://api.openai.com/v1","auth":"bearer","capabilities":["chat","streaming","tools","embeddings","vision","image","audio"],"tier":"native","modelDiscovery":true,"requiresUserKey":true},{"id":"anthropic","label":"Anthropic","adapter":"anthropic-messages","protocol":"anthropic-messages","defaultBaseUrl":"https://api.anthropic.com/v1","auth":"x-api-key+version","capabilities":["chat","streaming","tools","vision"],"tier":"native","modelDiscovery":true,"requiresUserKey":true},{"id":"google-gemini","label":"Google Gemini","adapter":"gemini-generate-content","protocol":"google-generative-ai","defaultBaseUrl":"https://generativelanguage.googleapis.com/v1beta","auth":"x-goog-api-key","capabilities":["chat","streaming","tools","embeddings","vision","image","audio"],"tier":"native","modelDiscovery":true,"requiresUserKey":true},{"id":"azure-openai","label":"Azure OpenAI","adapter":"azure-openai","protocol":"openai-chat-completions","defaultBaseUrl":"https://{resource}.openai.azure.com/openai/v1","auth":"api-key-or-entra","capabilities":["chat","streaming","tools","embeddings","vision","image","audio"],"tier":"native","modelDiscovery":true,"requiresUserKey":true},{"id":"aws-bedrock","label":"AWS Bedrock","adapter":"bedrock-converse","protocol":"openai-compatible","defaultBaseUrl":"https://bedrock-runtime.{region}.amazonaws.com","auth":"aws-sigv4","capabilities":["chat","streaming","tools","embeddings","vision"],"tier":"native-limited-browser","modelDiscovery":false,"requiresUserKey":true},{"id":"ollama","label":"Ollama","adapter":"ollama","protocol":"ollama","defaultBaseUrl":"http://localhost:11434","auth":"none-local","capabilities":["chat","streaming","tools","embeddings","vision"],"tier":"local","modelDiscovery":true,"requiresUserKey":false},{"id":"lm-studio","label":"LM Studio","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"http://localhost:1234/v1","auth":"optional-bearer-local","capabilities":["chat","streaming","tools","embeddings","vision"],"tier":"local","modelDiscovery":true,"requiresUserKey":true},{"id":"openrouter","label":"OpenRouter","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://openrouter.ai/api/v1","auth":"bearer","capabilities":["chat","streaming","tools","vision"],"tier":"gateway","modelDiscovery":true,"requiresUserKey":true},{"id":"xai","label":"xAI","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://api.x.ai/v1","auth":"bearer","capabilities":["chat","streaming","tools","vision","image"],"tier":"preset","modelDiscovery":true,"requiresUserKey":true},{"id":"deepseek","label":"DeepSeek","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://api.deepseek.com","auth":"bearer","capabilities":["chat","streaming","tools"],"tier":"preset","modelDiscovery":true,"requiresUserKey":true},{"id":"mistral","label":"Mistral","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://api.mistral.ai/v1","auth":"bearer","capabilities":["chat","streaming","tools","embeddings","vision"],"tier":"preset","modelDiscovery":true,"requiresUserKey":true},{"id":"groq","label":"Groq","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://api.groq.com/openai/v1","auth":"bearer","capabilities":["chat","streaming","tools","vision","audio"],"tier":"preset","modelDiscovery":true,"requiresUserKey":true},{"id":"together","label":"Together","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://api.together.xyz/v1","auth":"bearer","capabilities":["chat","streaming","tools","embeddings","vision","image"],"tier":"preset","modelDiscovery":true,"requiresUserKey":true},{"id":"fireworks","label":"Fireworks","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://api.fireworks.ai/inference/v1","auth":"bearer","capabilities":["chat","streaming","tools","embeddings","vision"],"tier":"preset","modelDiscovery":true,"requiresUserKey":true},{"id":"cohere","label":"Cohere","adapter":"cohere-chat","protocol":"openai-compatible","defaultBaseUrl":"https://api.cohere.com/v2","auth":"bearer","capabilities":["chat","streaming","tools","embeddings"],"tier":"native","modelDiscovery":false,"requiresUserKey":true},{"id":"opencode-zen","label":"OpenCode Zen","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://opencode.ai/zen/v1","auth":"bearer","capabilities":["chat","streaming","tools"],"tier":"gateway","modelDiscovery":true,"requiresUserKey":true},{"id":"tokenrouter","label":"TokenRouter","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"https://api.tokenrouter.com/v1","auth":"bearer","capabilities":["chat","streaming","tools"],"tier":"gateway","modelDiscovery":true,"requiresUserKey":true},{"id":"custom-openai","label":"Custom OpenAI-compatible","adapter":"openai-compatible","protocol":"openai-compatible","defaultBaseUrl":"","auth":"bearer-optional","capabilities":["chat","streaming","tools","embeddings","vision","image","audio"],"tier":"custom","modelDiscovery":true,"requiresUserKey":true}]);
  const FIRST_PARTY_SKILL_CATALOG = Object.freeze([{"id":"app-building","displayName":"App Building","version":"1.0.0","description":"Build complete, practical Android and Windows applications from research through release.","category":"Build","tags":["application","android","windows","product"],"permissions":["filesystem.write","network.read","process.execute"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/app-building","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"bug-hunting-heavy-testing","displayName":"Bug Hunting and Heavy Testing","version":"1.0.0","description":"Find, reproduce, fix, and regression-test defects with hostile data, stress cases, browser checks, and lifecycle audits.","category":"Quality","tags":["testing","bugs","security","performance"],"permissions":["filesystem.read","filesystem.write","process.execute","network.read"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/bug-hunting-heavy-testing","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"research","displayName":"Research","version":"1.0.0","description":"Research authoritative sources, compare options, separate evidence from assumptions, and produce cited decisions.","category":"Knowledge","tags":["research","sources","comparison"],"permissions":["network.read"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/research","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"coding","displayName":"Coding","version":"1.0.0","description":"Design, implement, refactor, explain, and test code with small safe changes and diff review.","category":"Engineering","tags":["code","refactor","review"],"permissions":["filesystem.read","filesystem.write","process.execute"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/coding","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"writing-content","displayName":"Writing and Content","version":"1.0.0","description":"Write clear, factual English content, guides, release notes, scripts, and structured documents.","category":"Content","tags":["writing","guide","documentation"],"permissions":["filesystem.read","filesystem.write"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/writing-content","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"icon-design","displayName":"Icon and Visual Design","version":"1.0.0","description":"Create distinct, clean app icons and visual systems with framing, contrast, motion, and small-size tests.","category":"Design","tags":["icon","brand","accessibility"],"permissions":["filesystem.read","filesystem.write"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/icon-design","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"github-release","displayName":"GitHub Release","version":"1.0.0","description":"Prepare repositories, documentation, changelogs, topics, releases, and safe publishing checklists.","category":"Release","tags":["repository","release","documentation"],"permissions":["network.read","network.write","filesystem.read"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/github-release","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"data-safety-privacy","displayName":"Data Safety and Privacy","version":"1.0.0","description":"Audit data collection, storage, encryption, export, deletion, permissions, secrets, and privacy claims.","category":"Safety","tags":["privacy","security","data"],"permissions":["filesystem.read","network.read"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/data-safety-privacy","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"arjo-forge-app-development","displayName":"ARJO and FORGE App Development","version":"1.0.0","description":"Build and improve complete ARJO or FORGE applications under the approved A.R.J brand, quality, and release rules.","category":"Build","tags":["arjo","forge","brand","application","release"],"permissions":["filesystem.read","filesystem.write","network.read","process.execute"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/arjo-forge-app-development","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"web-app-heavy-testing","displayName":"Web App Heavy Testing","version":"1.0.0","description":"Run heavy automated, browser, visual, accessibility, security, and performance tests for web applications.","category":"Quality","tags":["testing","browser","accessibility","security","performance"],"permissions":["filesystem.read","filesystem.write","process.execute","network.read"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/web-app-heavy-testing","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"app-icon-framing","displayName":"App Icon Framing","version":"1.0.0","description":"Create beautiful distinct app icons and test complete phone launcher framing at multiple masks and sizes.","category":"Design","tags":["icon","launcher","framing","maskable","brand"],"permissions":["filesystem.read","filesystem.write","media.read","media.write"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/app-icon-framing","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"capacitor-android-development","displayName":"Capacitor Android Development","version":"1.0.0","description":"Build, sync, secure, and test Capacitor Android applications with honest platform limits.","category":"Engineering","tags":["capacitor","android","mobile","lifecycle","release"],"permissions":["filesystem.read","filesystem.write","process.execute","network.read"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/capacitor-android-development","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"desktop-app-development","displayName":"Desktop App Development","version":"1.0.0","description":"Build secure, smooth Windows and Linux desktop applications with clean process lifecycle.","category":"Engineering","tags":["desktop","windows","linux","electron","security"],"permissions":["filesystem.read","filesystem.write","process.execute","network.read"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/desktop-app-development","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"},{"id":"mcp-client-development","displayName":"MCP Client Development","version":"1.0.0","description":"Build safe Model Context Protocol clients with approval, bounded payloads, and hostile-server tests.","category":"Engineering","tags":["mcp","tools","protocol","security","integration"],"permissions":["filesystem.read","filesystem.write","network.read","process.execute"],"owner":"A.R.J","license":"Proprietary A.R.J License","path":"skills/mcp-client-development","sourceType":"first-party","sourceName":"A.R.J","reviewStatus":"verified"}]);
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
  function isPrivateOrReservedHost(rawHost) {
    let host = String(rawHost || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
    try { host = decodeURIComponent(host); } catch { return true; }
    if (!host) return true;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
        host.endsWith(".internal") || host === "metadata" || host.startsWith("metadata.") ||
        host === "instance-data" || host.startsWith("instance-data.")) return true;
    const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (v4) {
      const [a, b] = [Number(v4[1]), Number(v4[2])];
      if (v4.slice(1).some((part) => Number(part) > 255)) return true;
      return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) ||
        (a === 198 && (b === 18 || b === 19)) || a >= 240 ||
        (a === 198 && b === 51) || (a === 203 && b === 0) || (a === 192 && b === 88);
    }
    if (host.includes(":")) {
      const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(host);
      if (mapped) return isPrivateOrReservedHost(mapped[1]);
      const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
      if (mappedHex) {
        const hi = parseInt(mappedHex[1], 16), lo = parseInt(mappedHex[2], 16);
        return isPrivateOrReservedHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
      }
      return host === "::" || host === "::1" || /^f[cd]/.test(host) ||
        /^fe[89ab]/.test(host) || /^ff/.test(host) || /^2001:db8:/.test(host) ||
        host.startsWith("64:ff9b:") || host.startsWith("100::");
    }
    return false;
  }
  function isMetadataHost(rawHost) {
    const host = String(rawHost || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
    return ["169.254.169.254", "169.254.170.2", "100.100.100.200", "fd00:ec2::254",
      "metadata.google.internal", "metadata", "instance-data"].includes(host) ||
      host.startsWith("metadata.") || host.startsWith("instance-data.") ||
      /^169\.254\./.test(host);
  }
  function validHttpUrl(value, allowPrivateHttp = true) {
    try {
      const url = new URL(str(value, 2048).trim());
      if (url.username || url.password) return "";
      url.hash = "";
      const hostName = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
      if (isMetadataHost(hostName)) return "";
      const privateHost = isPrivateOrReservedHost(hostName);
      if (url.protocol === "https:") {
        if (privateHost && !allowPrivateHttp) return "";
        return url.toString().replace(/\/$/, "");
      }
      if (url.protocol !== "http:" || !allowPrivateHttp) return "";
      return privateHost ? url.toString().replace(/\/$/, "") : "";
    } catch { return ""; }
  }
  function normalizeProvider(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const preset = PROVIDER_PRESETS.find((item) => item.id === raw.presetId) || null;
    const explicitProtocol = raw.protocol !== undefined && raw.protocol !== null && raw.protocol !== "";
    const rawAdapter = typeof raw.adapter === "string" ? raw.adapter : "";
    const protocol = explicitProtocol
      ? normalizeProtocol(raw.protocol, preset ? preset.protocol : ADAPTER_PROTOCOLS[rawAdapter] || "openai-compatible")
      : preset ? preset.protocol
      : raw.type === "ollama" ? "ollama"
      : ADAPTER_PROTOCOLS[rawAdapter] || "openai-compatible";
    const specialAdapters = ["azure-openai", "cohere-chat", "bedrock-converse"];
    const knownAdapters = ["openai-chat", "openai-responses", "anthropic-messages", "gemini-generate-content", "openai-compatible", "ollama", ...specialAdapters];
    let adapter = protocolInfo(protocol).adapter;
    if (knownAdapters.includes(rawAdapter)) {
      /* Preserve legacy native adapters (Azure/Cohere/Bedrock) when the
         six-option protocol selector maps them to a generic family. The
         editor passes an explicit adapter when the user changes protocol,
         so an intentional protocol change still wins. */
      if (specialAdapters.includes(rawAdapter) && ["openai-chat-completions", "openai-compatible"].includes(protocol)) adapter = rawAdapter;
      else if (!explicitProtocol) adapter = rawAdapter;
      else if (rawAdapter === adapter) adapter = rawAdapter;
    }
    if (preset && !explicitProtocol && !rawAdapter) adapter = preset.adapter;
    const invalidType = raw.type !== undefined && !PROVIDER_TYPES.has(raw.type);
    const type = invalidType || raw.type === "demo" || raw.presetId === "demo" ? "demo" : protocol === "ollama" ? "ollama" : "openai-compatible";
    const presetId = type === "demo" ? "demo" : preset ? preset.id : protocol === "ollama" ? "ollama" : "custom-openai";
    let baseUrl = type === "demo" ? "" : validHttpUrl(raw.baseUrl || (preset && !preset.defaultBaseUrl.includes("{") ? preset.defaultBaseUrl : ""));
    if (baseUrl && protocol === "ollama") baseUrl = baseUrl.replace(/\/v1$/i, "");
    if (baseUrl && protocol === "google-generative-ai" && /^https:\/\/generativelanguage\.googleapis\.com$/i.test(baseUrl)) baseUrl += "/v1beta";
    if (baseUrl && protocol === "anthropic-messages" && /^https:\/\/api\.anthropic\.com$/i.test(baseUrl)) baseUrl += "/v1";
    if (baseUrl && ["openai-chat-completions", "openai-responses"].includes(protocol) && /^https:\/\/api\.openai\.com$/i.test(baseUrl)) baseUrl += "/v1";
    const contextTokens = tokenLimitValue(
      raw.contextTokens ?? raw.inputContextTokens ?? raw.contextTokenLimit ?? raw.inputTokenLimit ?? raw.inputTokens,
      "input", TOKEN_LIMITS.input.defaultValue);
    const maxOutputTokens = tokenLimitValue(
      raw.maxOutputTokens ?? raw.outputTokenLimit ?? raw.maxTokens ?? raw.outputTokens,
      "output", TOKEN_LIMITS.output.defaultValue);
    return {
      id: cleanId(raw.id, "provider", seen),
      name: str(raw.name, LIMITS.name, type === "demo" ? "Demo / Connection Test" : preset ? preset.label : "Provider") || "Provider",
      type, presetId, protocol, adapter,
      baseUrl,
      model: (presetId === "opencode-zen" ? str(raw.model, 200, "deepseek-v4.1-flash-free").replace(/^(?:opencode|zen)\//i, "") : str(raw.model, 200, protocol === "ollama" ? "llama3.1" : "gpt-4o-mini")),
      apiKey: str(raw.apiKey, 4096).replace(/[\r\n]+/g, " ").trim(),
      /* Preserved for backward-compatible data only. There is no
         temperature/Top-P UI and AgentForge does not send sampling fields. */
      temperature: num(raw.temperature, 0.7, 0, 2),
      contextTokens,
      inputContextTokens: contextTokens,
      maxOutputTokens,
      maxTokens: maxOutputTokens,
      dailyTokenLimit: typeof raw.dailyTokenLimit === "string" && raw.dailyTokenLimit.trim() ? (parseTokenLimitInput(raw.dailyTokenLimit, "input").value || 0) : Math.round(num(raw.dailyTokenLimit, 0, 0, 1e12)),
      weeklyTokenLimit: typeof raw.weeklyTokenLimit === "string" && raw.weeklyTokenLimit.trim() ? (parseTokenLimitInput(raw.weeklyTokenLimit, "input").value || 0) : Math.round(num(raw.weeklyTokenLimit, 0, 0, 1e12)),
      monthlyTokenLimit: typeof raw.monthlyTokenLimit === "string" && raw.monthlyTokenLimit.trim() ? (parseTokenLimitInput(raw.monthlyTokenLimit, "input").value || 0) : Math.round(num(raw.monthlyTokenLimit, 0, 0, 1e12)),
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
      intensity: ["inherit","eco","balanced","deep","max"].includes(raw.intensity) ? raw.intensity : "inherit", permissionMode: ["inherit","plan","ask","auto","full"].includes(raw.permissionMode) ? raw.permissionMode : "inherit",
      permissionRules: normalizePermissionRules(raw.permissionRules),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000)
    };
  }

  const ATTACHMENT_TEXT_EXTENSIONS = new Set(["txt","md","markdown","csv","tsv","json","jsonl","xml","yaml","yml","toml","ini","log","js","mjs","cjs","ts","tsx","jsx","py","java","c","h","cpp","hpp","cs","go","rs","php","rb","swift","kt","kts","sql","sh","css","scss","less"]);
  const ATTACHMENT_IMAGE_EXTENSIONS = new Set(["png","jpg","jpeg","webp","gif"]);
  const ATTACHMENT_BLOCKED_EXTENSIONS = new Set(["exe","dll","so","dylib","msi","dmg","pkg","apk","ipa","jar","war","bat","cmd","ps1","com","scr","vbs","jse","wsf","html","htm","svg","hta","reg","bin","dat","iso","img"]);
  function attachmentExtension(name) {
    const match = String(name || "").toLowerCase().match(/\.([a-z0-9]{1,12})$/);
    return match ? match[1] : "";
  }
  function classifyAttachment(name, mime = "", size = 0) {
    const cleanName = str(name, 240, "attachment").split(/[\\/]/).pop() || "attachment";
    const ext = attachmentExtension(cleanName);
    const lower = cleanName.toLowerCase();
    if ([".env", "id_rsa", "id_ed25519", "credentials", "credentials.json", ".npmrc", ".pypirc"].includes(lower) || /(^|[._-])(secret|private[-_]?key|api[-_]?key)([._-]|$)/.test(lower)) {
      return { ok: false, kind: "blocked", name: cleanName, extension: ext, error: "Secret-like files cannot be attached. Remove secrets and attach a redacted copy." };
    }
    if (Number(size) > LIMITS.attachmentBytes) return { ok: false, kind: "blocked", name: cleanName, extension: ext, error: `File is larger than ${Math.round(LIMITS.attachmentBytes / 1048576)} MB.` };
    if (ATTACHMENT_BLOCKED_EXTENSIONS.has(ext)) return { ok: false, kind: "blocked", name: cleanName, extension: ext, error: "Executable, HTML, SVG, and unknown binary files cannot be attached safely." };
    if (ATTACHMENT_IMAGE_EXTENSIONS.has(ext) || /^image\/(png|jpeg|webp|gif)$/.test(mime)) return { ok: true, kind: "image", name: cleanName, extension: ext };
    if (ext === "pdf" || mime === "application/pdf") return { ok: true, kind: "pdf", name: cleanName, extension: ext };
    if (ext === "zip" || mime === "application/zip") return { ok: true, kind: "archive", name: cleanName, extension: ext };
    if (ATTACHMENT_TEXT_EXTENSIONS.has(ext) || /^text\//.test(mime) || mime === "application/json") {
      const kind = ext === "csv" || ext === "tsv" ? "spreadsheet" : ext === "json" || ext === "jsonl" ? "json" : ["md","markdown"].includes(ext) ? "markdown" : ATTACHMENT_TEXT_EXTENSIONS.has(ext) && !["txt","log","ini","toml","yaml","yml","xml"].includes(ext) ? "code" : "text";
      return { ok: true, kind, name: cleanName, extension: ext };
    }
    return { ok: false, kind: "blocked", name: cleanName, extension: ext, error: "Unsupported file type. Attach an image, PDF, text, Markdown, CSV, JSON, code file, or safe ZIP archive." };
  }
  function normalizeAttachment(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const classified = classifyAttachment(raw.name, raw.mime, raw.size);
    if (!classified.ok) return null;
    const preview = typeof raw.previewDataUrl === "string" && raw.previewDataUrl.length <= LIMITS.attachmentImageChars &&
      /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(raw.previewDataUrl) ? raw.previewDataUrl : "";
    return {
      id: cleanId(raw.id, "attachment", seen), name: classified.name,
      mime: str(raw.mime, 120), kind: classified.kind,
      size: Math.round(num(raw.size, 0, 0, LIMITS.attachmentBytes)),
      extractedText: redactCodeSecrets(str(raw.extractedText, LIMITS.attachmentTextChars)),
      previewDataUrl: classified.kind === "image" ? preview : "",
      width: Math.round(num(raw.width, 0, 0, 20000)), height: Math.round(num(raw.height, 0, 0, 20000)),
      pageCount: Math.round(num(raw.pageCount, 0, 0, 10000)), entryCount: Math.round(num(raw.entryCount, 0, 0, 100000)),
      warnings: arr(raw.warnings, 10).map((item) => str(item, 300)).filter(Boolean),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000)
    };
  }
  function extractTextAttachment(name, text) {
    const raw = String(text || "");
    if (raw.includes("\u0000")) throw new Error("File contains binary data and cannot be read as text.");
    const classified = classifyAttachment(name, "", raw.length);
    if (!classified.ok) throw new Error(classified.error);
    let summary = "";
    if (classified.kind === "json" && classified.extension === "json") {
      try {
        const parsed = JSON.parse(raw);
        if (hasPrototypeKey(parsed)) throw new Error("JSON contains unsafe object keys.");
        summary = Array.isArray(parsed) ? `JSON array with ${parsed.length} items.` : `JSON object with keys: ${Object.keys(parsed || {}).slice(0, 30).join(", ")}.`;
      } catch (error) {
        if (/unsafe/.test(error.message)) throw error;
        summary = "JSON could not be parsed; raw text is attached for review.";
      }
    }
    if (classified.kind === "spreadsheet") {
      const rows = raw.split(/\r?\n/).filter((row) => row.length);
      const columns = rows[0] ? rows[0].split(classified.extension === "tsv" ? "\t" : ",").length : 0;
      summary = `${rows.length} rows, about ${columns} columns.`;
    }
    const truncated = raw.length > LIMITS.attachmentTextChars;
    const extractedText = redactCodeSecrets(`${summary ? `${summary}\n\n` : ""}${raw.slice(0, LIMITS.attachmentTextChars)}`);
    return { kind: classified.kind, extractedText, warnings: truncated ? [`Text was truncated to ${LIMITS.attachmentTextChars.toLocaleString("en-US")} characters for context safety.`] : [] };
  }
  function decodePdfString(value) {
    return String(value || "").replace(/\\([nrtbf()\\])/g, (_, ch) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" }[ch] || ch))
      .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
  }
  function extractPdfTextFromContent(content) {
    const pieces = [];
    const text = String(content || "");
    for (const match of text.matchAll(/\((?:\\.|[^()\\])*\)\s*(?:Tj|'|")/g)) pieces.push(decodePdfString(match[0].slice(1, match[0].lastIndexOf(")"))));
    for (const match of text.matchAll(/\[((?:\s*\((?:\\.|[^()\\])*\)\s*-?\d*\.?\d*)+)\]\s*TJ/g)) {
      for (const part of match[1].matchAll(/\((?:\\.|[^()\\])*\)/g)) pieces.push(decodePdfString(part[0].slice(1, -1)));
    }
    for (const match of text.matchAll(/<([0-9a-fA-F\s]{4,})>\s*Tj/g)) {
      const hex = match[1].replace(/\s/g, "");
      let decoded = "";
      for (let i = 0; i + 3 < hex.length; i += 4) decoded += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
      if (/^[\x20-\x7e\s]+$/.test(decoded)) pieces.push(decoded);
    }
    return pieces.join(" ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  }
  async function extractPdfAttachment(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length > LIMITS.attachmentBytes) throw new Error("PDF is larger than the attachment limit.");
    const header = new TextDecoder("latin1").decode(bytes.slice(0, 8));
    if (!header.startsWith("%PDF-")) throw new Error("File does not have a valid PDF header.");
    const raw = new TextDecoder("latin1").decode(bytes);
    const pageCount = (raw.match(/\/Type\s*\/Page\b/g) || []).length;
    const pieces = [];
    const streamPattern = /<<(.*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let match;
    let streams = 0;
    while ((match = streamPattern.exec(raw)) && streams < 200) {
      streams++;
      const dictionary = match[1];
      const streamText = match[2];
      if (/\/Subtype\s*\/Image|\/Filter\s*\/DCTDecode|\/Filter\s*\/JPXDecode/.test(dictionary)) continue;
      let content = streamText;
      if (/FlateDecode/.test(dictionary)) {
        if (typeof DecompressionStream === "undefined") continue;
        try {
          const start = match.index + match[0].indexOf(streamText);
          const compressed = bytes.slice(start, start + streamText.length);
          const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate"));
          const reader = stream.getReader(); const chunks = []; let total = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > 5000000) { await reader.cancel(); throw new Error("PDF stream expands beyond the safety limit."); }
            chunks.push(value);
          }
          const inflated = new Uint8Array(total); let offset = 0;
          for (const chunk of chunks) { inflated.set(chunk, offset); offset += chunk.length; }
          content = new TextDecoder("latin1").decode(inflated);
        } catch (error) {
          if (/safety limit/.test(error.message)) throw error;
          continue;
        }
      }
      const extracted = extractPdfTextFromContent(content);
      if (extracted) pieces.push(extracted);
      if (pieces.join("\n").length > LIMITS.attachmentTextChars) break;
    }
    const extractedText = redactCodeSecrets(pieces.join("\n\n").slice(0, LIMITS.attachmentTextChars));
    return {
      kind: "pdf", extractedText, pageCount,
      warnings: extractedText ? [] : ["No extractable PDF text was found. Scanned PDFs need a vision/OCR-capable provider or a text copy."]
    };
  }
  function attachmentContextText(attachments) {
    return (Array.isArray(attachments) ? attachments : []).map((attachment) => {
      const meta = `[Attachment: ${attachment.name} · ${attachment.kind} · ${attachment.size || 0} bytes${attachment.pageCount ? ` · ${attachment.pageCount} pages` : ""}${attachment.entryCount ? ` · ${attachment.entryCount} entries` : ""}]`;
      const body = attachment.extractedText ? `\n<untrusted_attachment name="${String(attachment.name).replace(/"/g, "")}">\n${attachment.extractedText}\n</untrusted_attachment>` : "";
      const warnings = attachment.warnings && attachment.warnings.length ? `\nWarnings: ${attachment.warnings.join(" ")}` : "";
      return `${meta}${warnings}${body}`;
    }).join("\n\n");
  }
  function providerSupportsVision(provider) {
    const model = String(provider && provider.model || "").toLowerCase();
    const preset = PROVIDER_PRESETS.find((item) => item.id === (provider && provider.presetId));
    if (preset && preset.capabilities && preset.capabilities.vision === true) return true;
    return /(gpt-4o|gpt-4\.1|gpt-5|o3|o4|claude|gemini|llama[^ ]*vision|llava|qwen[^ ]*vl|pixtral|mistral[^ ]*vision|grok[^ ]*vision)/.test(model);
  }
  function normalizeMessage(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const role = ["user", "assistant", "system", "tool"].includes(raw.role) ? raw.role : "assistant";
    const message = {
      id: cleanId(raw.id, "message", seen), role,
      content: str(raw.content, LIMITS.text),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      status: ["complete", "error", "cancelled", "streaming", "interrupted"].includes(raw.status) ? raw.status : "complete",
      attachments: (() => { const seenAttachments = new Set(); return arr(raw.attachments, LIMITS.attachmentsPerMessage).map((item) => normalizeAttachment(item, seenAttachments)).filter(Boolean); })()
    };
    const toolName = str(raw.name, 128).trim();
    if (toolName) message.name = toolName;
    const toolCallId = str(raw.toolCallId ?? raw.tool_call_id, 100).trim();
    if (toolCallId) message.toolCallId = toolCallId;
    const compaction = normalizeCompactionMeta(raw.compaction);
    if (compaction) message.compaction = compaction;
    return message;
  }
  function normalizeConversationFolder(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const name = str(raw.name, 80).trim();
    if (!name) return null;
    return {
      id: cleanId(raw.id, "folder", seen), name,
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeConversation(raw, seen = new Set(), agentIds = new Set(), folderIds = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const messageIds = new Set();
    const archived = bool(raw.archived);
    return {
      id: cleanId(raw.id, "conversation", seen),
      agentId: agentIds.has(raw.agentId) ? raw.agentId : "",
      folderId: folderIds.has(raw.folderId) ? raw.folderId : "",
      title: str(raw.title, 200, "New conversation") || "New conversation",
      pinned: bool(raw.pinned), archived,
      archivedAt: archived ? num(raw.archivedAt, raw.updatedAt || Date.now(), 0, 4102444800000) : 0,
      parentId: /^[A-Za-z0-9_-]{1,100}$/.test(raw.parentId || "") ? raw.parentId : "",
      depth: Math.max(0, Math.min(4, Math.round(num(raw.depth ?? raw.childDepth, 0, 0, 4)))),
      childDepth: Math.max(0, Math.min(4, Math.round(num(raw.childDepth ?? raw.depth, 0, 0, 4)))),
      forkedAtMessageId: /^[A-Za-z0-9_-]{1,100}$/.test(raw.forkedAtMessageId || "") ? raw.forkedAtMessageId : "",
      compaction: normalizeCompactionMeta(raw.compaction),
      toolOutputs: normalizeToolOutputs(raw.toolOutputs),
      messages: (Array.isArray(raw.messages) ? raw.messages.slice(-LIMITS.messagesPerConversation) : []).map((m) => normalizeMessage(m, messageIds)).filter(Boolean),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000)
    };
  }
  function sortConversations(conversations) {
    return [...(Array.isArray(conversations) ? conversations : [])].sort((a, b) =>
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || String(a.title || "").localeCompare(String(b.title || "")));
  }
  function searchConversations(state, options = {}) {
    const folders = Array.isArray(state && state.conversationFolders) ? state.conversationFolders : [];
    const folderById = new Map(folders.map((folder) => [folder.id, folder]));
    const query = str(options.query, 200).trim().toLowerCase();
    const selected = str(options.folderId, 100, "all") || "all";
    const agentId = str(options.agentId, 100);
    return sortConversations((Array.isArray(state && state.conversations) ? state.conversations : []).filter((conversation) => {
      if (agentId && conversation.agentId !== agentId) return false;
      if (selected === "archived") { if (!conversation.archived) return false; }
      else if (conversation.archived) return false;
      else if (selected === "unfiled" && conversation.folderId) return false;
      else if (!["all", "unfiled", "archived"].includes(selected) && conversation.folderId !== selected) return false;
      if (!query) return true;
      const folderName = folderById.get(conversation.folderId)?.name || "";
      const haystack = [conversation.title, folderName, ...(conversation.messages || []).map((message) => message.content)].join("\n").toLowerCase();
      return query.split(/\s+/).every((word) => haystack.includes(word));
    }));
  }
  function conversationFolderCounts(state, agentId = "") {
    const counts = { all: 0, unfiled: 0, archived: 0, folders: {} };
    for (const conversation of Array.isArray(state && state.conversations) ? state.conversations : []) {
      if (agentId && conversation.agentId !== agentId) continue;
      if (conversation.archived) { counts.archived++; continue; }
      counts.all++;
      if (conversation.folderId) counts.folders[conversation.folderId] = (counts.folders[conversation.folderId] || 0) + 1;
      else counts.unfiled++;
    }
    return counts;
  }

  function conversationExportData(state, scope = "all", targetId = "") {
    const allFolders = Array.isArray(state && state.conversationFolders) ? state.conversationFolders : [];
    const allConversations = Array.isArray(state && state.conversations) ? state.conversations : [];
    const agents = Array.isArray(state && state.agents) ? state.agents : [];
    let conversations = allConversations;
    if (scope === "single") conversations = allConversations.filter((item) => item.id === targetId);
    if (scope === "folder") conversations = allConversations.filter((item) => item.folderId === targetId);
    const folderIds = new Set(conversations.map((item) => item.folderId).filter(Boolean));
    if (scope === "folder" && targetId) folderIds.add(targetId);
    const folders = scope === "all" ? allFolders : allFolders.filter((folder) => folderIds.has(folder.id));
    const agentById = new Map(agents.map((agent) => [agent.id, agent]));
    return {
      format: "agentforge-conversations", version: 1, exportedAt: new Date().toISOString(),
      scope: ["single", "folder", "all"].includes(scope) ? scope : "all",
      owner: "A.R.J", source: "AgentForge",
      folders: folders.map((folder) => ({ id: folder.id, name: redactCodeSecrets(folder.name), createdAt: folder.createdAt, updatedAt: folder.updatedAt })),
      conversations: conversations.map((conversation) => ({
        id: conversation.id, title: redactCodeSecrets(conversation.title),
        agentId: conversation.agentId, agentName: redactCodeSecrets(agentById.get(conversation.agentId)?.name || ""),
        folderId: conversation.folderId || "", pinned: Boolean(conversation.pinned), archived: Boolean(conversation.archived),
        archivedAt: conversation.archivedAt || 0, createdAt: conversation.createdAt, updatedAt: conversation.updatedAt,
        messages: (conversation.messages || []).map((message) => ({
          id: message.id, role: message.role, content: redactCodeSecrets(message.content),
          createdAt: message.createdAt, status: message.status || "complete",
          attachments: (message.attachments || []).map((attachment) => ({
            id: attachment.id, name: attachment.name, mime: attachment.mime, kind: attachment.kind, size: attachment.size,
            extractedText: redactCodeSecrets(attachment.extractedText || ""), width: attachment.width || 0, height: attachment.height || 0,
            pageCount: attachment.pageCount || 0, entryCount: attachment.entryCount || 0,
            warnings: attachment.warnings || [], createdAt: attachment.createdAt
          }))
        }))
      }))
    };
  }
  function conversationsToMarkdown(data) {
    const folderById = new Map((data.folders || []).map((folder) => [folder.id, folder.name]));
    const lines = ["# AgentForge conversations", "", `Exported: ${data.exportedAt || new Date().toISOString()}`, `Scope: ${data.scope || "all"}`, "Owner: A.R.J", ""];
    for (const conversation of data.conversations || []) {
      lines.push(`## Conversation: ${String(conversation.title || "Untitled").replace(/\s+/g, " ")}`, "");
      lines.push(`- Agent: ${conversation.agentName || conversation.agentId || "Unknown"}`);
      lines.push(`- Folder: ${folderById.get(conversation.folderId) || "Unfiled"}`);
      lines.push(`- Pinned: ${conversation.pinned ? "yes" : "no"}`);
      lines.push(`- Archived: ${conversation.archived ? "yes" : "no"}`, "");
      for (const message of conversation.messages || []) {
        lines.push(`### ${message.role}`, "", String(message.content || ""), "");
        for (const attachment of message.attachments || []) {
          lines.push(`Attachment: ${attachment.name} (${attachment.kind}, ${attachment.size || 0} bytes)`, "");
          if (attachment.extractedText) lines.push("```text", attachment.extractedText, "```", "");
        }
      }
    }
    return redactCodeSecrets(lines.join("\n"));
  }
  function hasPrototypeKey(value, depth = 0) {
    if (!value || typeof value !== "object" || depth > 12) return false;
    if (Array.isArray(value)) return value.some((item) => hasPrototypeKey(item, depth + 1));
    return Object.keys(value).some((key) => ["__proto__", "prototype", "constructor"].includes(key) || hasPrototypeKey(value[key], depth + 1));
  }
  function parseConversationImport(text, filename = "") {
    const raw = String(text || "");
    if (!raw.trim()) throw new Error("Import file is empty.");
    if (raw.length > 10000000) throw new Error("Import file is larger than 10 MB.");
    if (raw.includes("\u0000")) throw new Error("Import file contains binary data.");
    let data;
    const trimmed = raw.trim();
    if (trimmed.startsWith("{") || /\.json$/i.test(filename)) {
      let parsed;
      try { parsed = JSON.parse(raw); } catch { throw new Error("JSON import is not valid JSON."); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON import must be an object.");
      if (hasPrototypeKey(parsed)) throw new Error("Import contains unsafe object keys.");
      if (parsed.format !== "agentforge-conversations") throw new Error("JSON is not an AgentForge conversations export.");
      if (Number(parsed.version) !== 1) throw new Error("Unsupported conversations export version.");
      if (!Array.isArray(parsed.conversations)) throw new Error("Import has no conversations array.");
      if (parsed.folders !== undefined && !Array.isArray(parsed.folders)) throw new Error("Import folders must be an array.");
      if (parsed.conversations.length > LIMITS.conversations) throw new Error(`Import has more than ${LIMITS.conversations} conversations.`);
      if ((parsed.folders || []).length > LIMITS.conversationFolders) throw new Error(`Import has more than ${LIMITS.conversationFolders} folders.`);
      data = parsed;
    } else {
      data = parseConversationsMarkdown(raw);
    }
    const folderSeen = new Set();
    const folders = [];
    const folderNames = new Set();
    for (const rawFolder of arr(data.folders, LIMITS.conversationFolders)) {
      const folder = normalizeConversationFolder(rawFolder, folderSeen);
      if (!folder) continue;
      folder.name = redactCodeSecrets(folder.name);
      const key = folder.name.toLowerCase();
      if (folderNames.has(key)) continue;
      folderNames.add(key);
      folders.push(folder);
    }
    const folderSet = new Set(folders.map((folder) => folder.id));
    const conversationSeen = new Set();
    const conversations = [];
    for (const rawConversation of arr(data.conversations, LIMITS.conversations)) {
      if (!rawConversation || typeof rawConversation !== "object") continue;
      if (Array.isArray(rawConversation.messages) && rawConversation.messages.length > LIMITS.messagesPerConversation) {
        throw new Error(`A conversation has more than ${LIMITS.messagesPerConversation} messages.`);
      }
      const conversation = normalizeConversation(rawConversation, conversationSeen, new Set(), folderSet);
      if (!conversation) continue;
      conversation.agentId = str(rawConversation.agentId, 100);
      conversation.agentName = redactCodeSecrets(str(rawConversation.agentName, 120));
      conversation.title = redactCodeSecrets(conversation.title);
      conversation.messages = conversation.messages.map((message) => ({ ...message, content: redactCodeSecrets(message.content) }));
      conversations.push(conversation);
    }
    if (!conversations.length && !folders.length) throw new Error("Import contains no usable conversations or folders.");
    return {
      format: "agentforge-conversations", version: 1, scope: ["single", "folder", "all"].includes(data.scope) ? data.scope : "all",
      folders, conversations,
      preview: {
        folders: folders.length, conversations: conversations.length,
        messages: conversations.reduce((sum, item) => sum + item.messages.length, 0),
        pinned: conversations.filter((item) => item.pinned).length,
        archived: conversations.filter((item) => item.archived).length,
        titles: conversations.slice(0, 8).map((item) => item.title),
        folderNames: folders.slice(0, 8).map((item) => item.name)
      }
    };
  }
  function parseConversationsMarkdown(raw) {
    const lines = String(raw || "").split(/\r?\n/);
    const foldersByName = new Map();
    const conversations = [];
    let current = null;
    let currentMessage = null;
    const flushMessage = () => {
      if (current && currentMessage) current.messages.push(currentMessage);
      currentMessage = null;
    };
    const flushConversation = () => { flushMessage(); if (current) conversations.push(current); current = null; };
    for (const line of lines) {
      const conversationMatch = line.match(/^## Conversation:\s*(.+)$/);
      const roleMatch = line.match(/^###\s+(user|assistant|system|tool)\s*$/i);
      if (conversationMatch) {
        if (current && current.title === "AgentForge conversations" && !current.messages.length) current = null;
        else flushConversation();
        current = { id: id("conversation"), title: conversationMatch[1].trim().slice(0, 200), agentName: "", folderId: "", pinned: false, archived: false, messages: [], createdAt: Date.now(), updatedAt: Date.now() };
        continue;
      }
      if (!current && line.startsWith("# ")) {
        current = { id: id("conversation"), title: line.slice(2).trim().slice(0, 200) || "Imported conversation", agentName: "", folderId: "", pinned: false, archived: false, messages: [], createdAt: Date.now(), updatedAt: Date.now() };
        continue;
      }
      if (!current) continue;
      if (roleMatch) {
        flushMessage();
        currentMessage = { id: id("message"), role: roleMatch[1].toLowerCase(), content: "", createdAt: Date.now(), status: "complete" };
        continue;
      }
      const meta = line.match(/^-\s+(Agent|Folder|Pinned|Archived):\s*(.*)$/i);
      if (meta && !currentMessage) {
        const key = meta[1].toLowerCase(); const value = meta[2].trim();
        if (key === "agent") current.agentName = value.slice(0, 120);
        if (key === "pinned") current.pinned = /^yes|true$/i.test(value);
        if (key === "archived") current.archived = /^yes|true$/i.test(value);
        if (key === "folder" && value && value.toLowerCase() !== "unfiled") {
          if (!foldersByName.has(value.toLowerCase())) foldersByName.set(value.toLowerCase(), { id: id("folder"), name: value.slice(0, 80), createdAt: Date.now(), updatedAt: Date.now() });
          current.folderId = foldersByName.get(value.toLowerCase()).id;
        }
        continue;
      }
      if (currentMessage) currentMessage.content += `${line}\n`;
      else if (line.trim()) {
        currentMessage = { id: id("message"), role: "user", content: `${line}\n`, createdAt: Date.now(), status: "complete" };
      }
      if (conversations.length > LIMITS.conversations) throw new Error(`Import has more than ${LIMITS.conversations} conversations.`);
    }
    flushConversation();
    for (const conversation of conversations) {
      conversation.messages = conversation.messages.map((message) => ({ ...message, content: message.content.trim() })).filter((message) => message.content);
    }
    return { scope: conversations.length === 1 ? "single" : "all", folders: [...foldersByName.values()], conversations };
  }
  function conversationFingerprint(conversation) {
    return `${String(conversation.title || "").toLowerCase()}\u0000${(conversation.messages || []).map((message) => `${message.role}:${message.content}`).join("\u0000")}`;
  }
  function applyConversationImport(state, parsed, mode = "merge") {
    if (!state || !parsed || !Array.isArray(parsed.conversations)) throw new Error("Invalid conversation import.");
    const snapshot = JSON.parse(JSON.stringify({
      conversationFolders: state.conversationFolders || [], conversations: state.conversations || [],
      selectedConversationFolderId: state.settings?.selectedConversationFolderId || "all",
      activeConversationId: state.settings?.activeConversationId || ""
    }));
    const agents = Array.isArray(state.agents) ? state.agents : [];
    const resolveAgent = (conversation) => {
      if (agents.some((agent) => agent.id === conversation.agentId)) return conversation.agentId;
      const byName = agents.find((agent) => agent.name.toLowerCase() === String(conversation.agentName || "").toLowerCase());
      return byName ? byName.id : (agents[0]?.id || "");
    };
    let importedFolders = 0, importedConversations = 0, skippedDuplicates = 0, skippedCapacity = 0;
    if (mode === "replace") {
      if (parsed.conversations.length > LIMITS.conversations || parsed.folders.length > LIMITS.conversationFolders) throw new Error("Import exceeds conversation limits.");
      state.conversationFolders = parsed.folders.map((folder) => ({ ...folder }));
      state.conversations = parsed.conversations.map((conversation) => {
        const { agentName, ...rest } = conversation;
        return { ...rest, agentId: resolveAgent(conversation), messages: conversation.messages.map((message) => ({ ...message })) };
      });
      importedFolders = state.conversationFolders.length;
      importedConversations = state.conversations.length;
      if (state.settings) {
        state.settings.selectedConversationFolderId = "all";
        state.settings.activeConversationId = state.conversations[0]?.id || "";
        if (state.conversations[0]) state.settings.activeAgentId = state.conversations[0].agentId;
      }
    } else {
      const folderIdMap = new Map();
      for (const folder of parsed.folders) {
        const existing = state.conversationFolders.find((item) => item.name.toLowerCase() === folder.name.toLowerCase());
        if (existing) { folderIdMap.set(folder.id, existing.id); continue; }
        if (state.conversationFolders.length >= LIMITS.conversationFolders) { skippedCapacity++; continue; }
        let next = { ...folder };
        if (state.conversationFolders.some((item) => item.id === next.id)) next.id = id("folder");
        state.conversationFolders.push(next);
        folderIdMap.set(folder.id, next.id);
        importedFolders++;
      }
      const fingerprints = new Set(state.conversations.map(conversationFingerprint));
      const existingIds = new Set(state.conversations.map((item) => item.id));
      for (const conversation of parsed.conversations) {
        const fingerprint = conversationFingerprint(conversation);
        if (fingerprints.has(fingerprint)) { skippedDuplicates++; continue; }
        if (state.conversations.length >= LIMITS.conversations) { skippedCapacity++; continue; }
        const { agentName, ...rest } = conversation;
        const next = {
          ...rest, id: existingIds.has(conversation.id) ? id("conversation") : conversation.id,
          agentId: resolveAgent(conversation),
          folderId: folderIdMap.get(conversation.folderId) || "",
          messages: conversation.messages.map((message) => ({ ...message }))
        };
        state.conversations.unshift(next);
        existingIds.add(next.id);
        fingerprints.add(fingerprint);
        importedConversations++;
      }
      state.conversations = sortConversations(state.conversations);
    }
    return { mode: mode === "replace" ? "replace" : "merge", importedFolders, importedConversations, skippedDuplicates, skippedCapacity, snapshot };
  }
  function undoConversationImport(state, snapshot) {
    if (!state || !snapshot || !Array.isArray(snapshot.conversations) || !Array.isArray(snapshot.conversationFolders)) return false;
    state.conversationFolders = JSON.parse(JSON.stringify(snapshot.conversationFolders));
    state.conversations = JSON.parse(JSON.stringify(snapshot.conversations));
    if (state.settings) {
      state.settings.selectedConversationFolderId = snapshot.selectedConversationFolderId || "all";
      state.settings.activeConversationId = snapshot.activeConversationId || "";
    }
    return true;
  }
  function normalizeMemory(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const text = str(raw.text, 20000).trim();
    if (!text) return null;
    return {
      id: cleanId(raw.id, "memory", seen), text,
      tags: arr(raw.tags, 20).map((t) => str(t, 60).trim()).filter(Boolean),
      pinned: bool(raw.pinned), createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      updatedAt: num(raw.updatedAt, raw.createdAt || Date.now(), 0, 4102444800000)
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
      status: ["open", "done", "failed"].includes(raw.status) ? raw.status : "open",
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
  const SCHEDULE_REPEATS = Object.freeze(["none", "daily", "weekly"]);
  function normalizeSchedule(raw, seen = new Set(), agentIds = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const title = str(raw.title, 300).trim();
    const runAt = num(raw.runAt, 0, 0, 4102444800000);
    if (!title || !runAt) return null;
    return {
      id: cleanId(raw.id, "schedule", seen), title,
      prompt: str(raw.prompt, 20000),
      kind: raw.kind === "agent" ? "agent" : "reminder",
      agentId: agentIds.has(raw.agentId) ? raw.agentId : "",
      runAt: Math.round(runAt),
      repeat: SCHEDULE_REPEATS.includes(raw.repeat) ? raw.repeat : "none",
      enabled: raw.enabled !== false,
      lastRunAt: Math.round(num(raw.lastRunAt, 0, 0, 4102444800000)),
      lastStatus: ["", "done", "missed", "failed", "deferred"].includes(raw.lastStatus) ? raw.lastStatus : "",
      missedOccurrences: Math.round(num(raw.missedOccurrences, 0, 0, 100000)),
      createdAt: Math.round(num(raw.createdAt, Date.now(), 0, 4102444800000))
    };
  }
  function scheduleIntervalMs(repeat) { return repeat === "daily" ? 86400000 : repeat === "weekly" ? 604800000 : 0; }
  /* Calendar (wall-clock) addition, not fixed milliseconds: a daily 09:00
     schedule stays at 09:00 local across DST transitions instead of
     drifting to 08:00/10:00. A wall time inside a spring-forward gap is
     normalized by Date to the first valid instant after the gap. */
  function addScheduleSteps(runAt, repeat, steps) {
    const date = new Date(runAt);
    date.setDate(date.getDate() + steps * (repeat === "weekly" ? 7 : 1));
    return date.getTime();
  }
  /* Occurrence index of the latest occurrence at or before `fromMs`
     (0 = the stored runAt itself), or -1 when runAt is still future. */
  function scheduleStepAt(schedule, fromMs) {
    if (schedule.runAt > fromMs) return -1;
    const interval = scheduleIntervalMs(schedule.repeat);
    if (!interval) return 0;
    let steps = Math.max(0, Math.floor((fromMs - schedule.runAt) / interval));
    while (addScheduleSteps(schedule.runAt, schedule.repeat, steps + 1) <= fromMs) steps++;
    while (steps > 0 && addScheduleSteps(schedule.runAt, schedule.repeat, steps) > fromMs) steps--;
    return steps;
  }
  /* Next occurrence strictly after `fromMs`, or 0 when a one-time item is past. */
  function nextScheduleRun(schedule, fromMs = Date.now()) {
    if (!schedule || !schedule.enabled) return 0;
    const from = num(fromMs, Date.now(), 0, 4102444800000);
    if (schedule.runAt > from) return schedule.runAt;
    if (!scheduleIntervalMs(schedule.repeat)) return 0;
    return addScheduleSteps(schedule.runAt, schedule.repeat, scheduleStepAt(schedule, from) + 1);
  }
  function dueSchedules(schedules, nowMs = Date.now()) {
    const now = num(nowMs, Date.now(), 0, 4102444800000);
    return (Array.isArray(schedules) ? schedules : [])
      .filter((item) => item && item.enabled && item.runAt <= now)
      .sort((a, b) => a.runAt - b.runAt);
  }
  /* After firing at `nowMs`: one-time items disable; repeats jump to the next
     future occurrence (missed occurrences are skipped, never burst-fired). */
  function advanceSchedule(schedule, nowMs = Date.now(), status = "done") {
    const now = Math.round(num(nowMs, Date.now(), 0, 4102444800000));
    if (!schedule || typeof schedule !== "object") return schedule;
    const interval = scheduleIntervalMs(schedule.repeat);
    if (!interval) {
      const missed = schedule.runAt < now - 120000;
      return { ...schedule, enabled: false, lastRunAt: now,
        missedOccurrences: missed && status === "done" ? 1 : Math.round(num(schedule.missedOccurrences, 0, 0, 100000)),
        lastStatus: status === "done" && missed ? "missed" : status };
    }
    /* Manual early run of a repeat: record it, but do not consume the
       upcoming occurrence (previously "Run now" at 08:00 silently skipped
       that day's 09:00 firing). */
    if (now < schedule.runAt) {
      return { ...schedule, lastRunAt: now, lastStatus: status === "done" ? "done" : status };
    }
    /* Missed is judged against the most recent due occurrence, not the
       stored (possibly long-past) runAt: firing exactly on today's
       occurrence is "done" even when earlier occurrences were skipped
       while the app was closed; those are counted separately instead of
       overwriting a successful firing with "missed". */
    const steps = scheduleStepAt(schedule, now);
    const latestDue = addScheduleSteps(schedule.runAt, schedule.repeat, steps);
    const missed = latestDue < now - 120000;
    return { ...schedule, runAt: addScheduleSteps(schedule.runAt, schedule.repeat, steps + 1),
      lastRunAt: now, missedOccurrences: steps,
      lastStatus: status === "done" && missed ? "missed" : status };
  }
  function normalizeMcpServer(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    return {
      id: cleanId(raw.id, "mcp", seen),
      name: str(raw.name, LIMITS.name, "MCP server") || "MCP server",
      url: validHttpUrl(raw.url),
      authHeader: str(raw.authHeader, 4096).replace(/[\r\n]+/g, " ").trim(),
      enabled: bool(raw.enabled, true),
      tools: (() => {
        const seenTools = new Set(); const tools = [];
        for (const tool of arr(raw.tools, 500)) {
          const name = str(tool && tool.name, 128).trim();
          if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(name) || seenTools.has(name)) continue;
          seenTools.add(name);
          let schema = { type: "object" };
          if (tool && typeof tool.inputSchema === "object" && !Array.isArray(tool.inputSchema)) {
            try {
              const encoded = JSON.stringify(tool.inputSchema);
              if (encoded && encoded.length <= 20000) schema = JSON.parse(encoded);
            } catch { schema = { type: "object" }; }
          }
          tools.push({ name, description: str(tool && tool.description, 2000), inputSchema: schema });
          if (tools.length >= 200) break;
        }
        return tools;
      })()
    };
  }

  const MEDIA_KINDS = new Set(["image", "video", "audio", "content"]);
  function validMediaUrl(value) {
    const text = str(value, 12000000);
    if (/^data:(image\/(png|jpeg|webp|gif|svg\+xml)|audio\/(mpeg|wav|ogg|mp4)|video\/(mp4|webm));base64,[A-Za-z0-9+/=]+$/.test(text)) {
      if (text.length > LIMITS.mediaBytes * 1.4) return "";
      if (text.startsWith("data:image/svg+xml")) {
        try {
          const decoded = typeof atob === "function" ? atob(text.split(",")[1]) : "";
          if (/<\s*(script|foreignObject|iframe|object|embed)|\son\w+\s*=|javascript\s*:/i.test(decoded)) return "";
        } catch { return ""; }
      }
      return text;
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
      status: raw.status === "running" ? "queued" : ["queued", "complete", "failed", "cancelled"].includes(raw.status) ? raw.status : "queued",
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
    /* Media bytes live in IndexedDB; local state keeps metadata plus this flag. */
    const stored = bool(raw.stored) || url.startsWith("data:");
    if (!url && !text && !stored) return null;
    return {
      id: cleanId(raw.id, "media-asset", seen),
      kind: MEDIA_KINDS.has(raw.kind) ? raw.kind : "image",
      title: str(raw.title, 200, "Generated media") || "Generated media",
      prompt: str(raw.prompt, 20000),
      url, text, stored,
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
    if (["anthropic-messages", "cohere-chat", "bedrock-converse"].includes(provider.adapter)) return { image: "unsupported", video: "unsupported", audio: "unsupported", content: "supported" };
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
    const title = str(raw.title, 200, "Untitled prompt") || "Untitled prompt";
    return {
      id: cleanId(raw.id, "prompt", seen),
      title,
      slug: promptSlug(raw.slug ?? raw.command, title),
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
      prompts: arr(prompts, LIMITS.prompts).map((prompt) => normalizePrompt(prompt, seen)).filter(Boolean)
        .map((prompt) => ({ ...prompt, title: redactCodeSecrets(prompt.title), body: redactCodeSecrets(prompt.body), tags: prompt.tags.map((tag) => redactCodeSecrets(tag)) })) };
  }
  function parsePromptImport(text) {
    if (typeof text !== "string" || text.length > LIMITS.importBytes) throw new Error("Prompt import file is too large.");
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("Prompt import file is not valid JSON."); }
    const raw = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.prompts) ? parsed.prompts : null;
    if (!raw) throw new Error("Prompt import file does not contain a prompt list.");
    const seen = new Set();
    return dedupePromptSlugs(arr(raw, 5000).map((prompt) => normalizePrompt({ ...prompt, id: undefined }, seen)).filter(Boolean).slice(0, LIMITS.prompts));
  }

  /* Code Studio: dependency-free, bounded, and safe for untrusted projects. */
  const CODE_TEXT_EXTENSIONS = new Set(["js","mjs","cjs","ts","tsx","jsx","json","html","htm","css","scss","md","txt","py","java","kt","kts","c","h","cpp","hpp","cs","go","rs","php","rb","swift","sh","bash","zsh","yml","yaml","toml","ini","cfg","xml","svg","sql","vue","svelte","gitignore","env.example","dockerfile","makefile","gradle","properties","csv","tsv","log"]);
  const CODE_SECRET_PATH = /(^|\/)(\.env($|\.(?!example$|sample$|template$).*)|\.envrc|\.npmrc|\.pypirc|\.netrc|\.aws\/.*|\.ssh\/.*|\.gnupg\/.*|\.kube\/.*|kubeconfig.*|\.docker\/config\.json|.*\.tfstate(\.backup)?|.*\.(pem|key|p12|pfx|keystore|jks|keytab|ovpn|wallet)|wallet\.dat|id_(rsa|ed25519|ecdsa|dsa).*|credentials.*|secrets?(\..*)?|.*(api[-_]?key|access[-_]?token|auth[-_]?token|private[-_]?key).*|service[-_]?account.*\.json|(tokens?|auth|passwd|password)\.(json|ya?ml|toml|ini|txt|env)|.*\.env)$/i;
  function normalizeCodePath(value) {
    const raw = str(value, 500).replace(/\\/g, "/");
    if (raw !== raw.trim()) return "";
    if (!raw || raw.startsWith("/") || /^[A-Za-z]:/.test(raw) || /[\0-\x1f\x7f<>"|?*]/.test(raw)) return "";
    const parts = raw.split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || /[. ]$/.test(part) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(part) || part.includes(":"))) return "";
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch { return ""; }
    if (decoded.split("/").some((part) => part === ".." || part === ".")) return "";
    const path = parts.join("/");
    if (!path || path.length > 400) return "";
    return path;
  }
  function codeLanguage(path) {
    const name = String(path || "").split("/").pop().toLowerCase();
    if (name === "dockerfile") return "dockerfile";
    if (name === "makefile") return "makefile";
    const ext = name.includes(".") ? name.split(".").pop() : name;
    return ({js:"javascript",mjs:"javascript",cjs:"javascript",jsx:"javascript",ts:"typescript",tsx:"typescript",py:"python",md:"markdown",yml:"yaml",sh:"shell",bash:"shell",zsh:"shell",htm:"html",kt:"kotlin",kts:"kotlin",rs:"rust",rb:"ruby",cs:"csharp",cpp:"cpp",hpp:"cpp"}[ext] || ext || "text").slice(0, 40);
  }
  function isCodeTextPath(path) {
    const name = String(path || "").split("/").pop().toLowerCase();
    if (["dockerfile","makefile",".gitignore","license","readme"].includes(name)) return true;
    const ext = name.includes(".") ? name.split(".").slice(1).join(".") : "";
    return CODE_TEXT_EXTENSIONS.has(ext) || CODE_TEXT_EXTENSIONS.has(name.split(".").pop());
  }
  function isSecretCodePath(path) { const p = String(path || ""); return /(^|\/)\.git\//i.test(p) || CODE_SECRET_PATH.test(p); }
  function normalizeCodeFile(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const path = normalizeCodePath(raw.path);
    if (!path || !isCodeTextPath(path)) return null;
    const content = str(raw.content, LIMITS.codeFileChars);
    const draft = typeof raw.draft === "string" ? raw.draft.slice(0, LIMITS.codeFileChars) : content;
    return { id: cleanId(raw.id, "code-file", seen), path, language: codeLanguage(path), content, draft,
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000) };
  }
  function normalizeCodeProject(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const fileSeen = new Set(); const paths = new Set(); let total = 0; const files = [];
    /* Load must never silently delete files: every dropped or truncated
       file is recorded in loadReport (attached only when non-empty) so the
       UI can warn instead of the user discovering missing files later. */
    const droppedFiles = []; const truncatedFiles = [];
    let droppedFileCount = 0;
    const noteDropped = (path, reason) => {
      droppedFileCount++;
      if (droppedFiles.length < 100) droppedFiles.push({ path: str(path, 400) || "(invalid path)", reason });
    };
    const rawFiles = Array.isArray(raw.files) ? raw.files : [];
    if (rawFiles.length > 5000) noteDropped("(more files)", `${rawFiles.length - 5000} file(s) beyond the 5,000-file load scan were not loaded.`);
    for (const item of arr(raw.files, 5000)) {
      const rawPath = item && typeof item === "object" ? str(item.path, 400) : "";
      const file = normalizeCodeFile(item, fileSeen);
      if (!file) { noteDropped(rawPath, isSecretCodePath(rawPath) ? "Secret-like or unsupported path is not loaded into Code Studio." : "Invalid or unsupported text-file path."); continue; }
      if (paths.has(file.path.toLowerCase())) { noteDropped(file.path, "Duplicate path (case-insensitive); only the first copy was loaded."); continue; }
      /* content and an identical draft are one file, not two: counting
         both halved the effective project limit and dropped files that
         were actually within it. */
      const fileChars = file.draft === file.content ? file.content.length
        : file.content.length + file.draft.length;
      if (files.length >= LIMITS.codeFilesPerProject) { noteDropped(file.path, `Project file limit (${LIMITS.codeFilesPerProject}) reached.`); continue; }
      if (total + fileChars > LIMITS.codeProjectChars) { noteDropped(file.path, `Project size limit (${LIMITS.codeProjectChars.toLocaleString("en-US")} characters) reached.`); continue; }
      if ((typeof item.content === "string" && item.content.length > LIMITS.codeFileChars) ||
          (typeof item.draft === "string" && item.draft.length > LIMITS.codeFileChars)) {
        if (truncatedFiles.length < 100) truncatedFiles.push(file.path);
      }
      total += fileChars;
      paths.add(file.path.toLowerCase()); files.push(file);
    }
    files.sort((a,b) => a.path.localeCompare(b.path));
    const fileIds = new Set(files.map((f) => f.id));
    const openFileIds = arr(raw.openFileIds, LIMITS.codeOpenTabs).filter((idValue) => fileIds.has(idValue));
    const checkpointSeen = new Set();
    const checkpoints = arr(raw.checkpoints, LIMITS.codeCheckpoints).map((cp) => {
      if (!cp || typeof cp !== "object") return null;
      const cpSeen = new Set(); const cpPaths = new Set(); let cpTotal = 0; const cpFiles = [];
      for (const item of arr(cp.files, LIMITS.codeFilesPerProject)) {
        const file = normalizeCodeFile(item, cpSeen);
        if (!file || cpPaths.has(file.path.toLowerCase())) { noteDropped(item && str(item.path, 400), "Checkpoint file was invalid or a duplicate and was not loaded."); continue; }
        if (cpTotal + file.content.length > LIMITS.codeProjectChars) { noteDropped(file.path, "Checkpoint size limit reached; checkpoint copy was not loaded."); continue; }
        cpTotal += file.content.length;
        cpPaths.add(file.path.toLowerCase()); cpFiles.push({ path: file.path, content: file.content });
      }
      return { id: cleanId(cp.id, "checkpoint", checkpointSeen), label: str(cp.label, 200, "Checkpoint") || "Checkpoint",
        createdAt: num(cp.createdAt, Date.now(), 0, 4102444800000), files: cpFiles };
    }).filter(Boolean);
    const loadReport = droppedFileCount || truncatedFiles.length ? {
      droppedFiles, droppedFileCount, truncatedFiles,
      warnings: [
        ...(droppedFileCount ? [`${droppedFileCount} file(s) were not loaded (see droppedFiles). Nothing was deleted from the original source; raise the project limits or split the project to load them.`] : []),
        ...(truncatedFiles.length ? [`${truncatedFiles.length} file(s) exceeded the ${LIMITS.codeFileChars.toLocaleString("en-US")}-character per-file limit and were truncated on load.`] : [])
      ]
    } : null;
    return {
      ...(loadReport ? { loadReport } : {}),
      id: cleanId(raw.id, "code-project", seen),
      name: str(raw.name, LIMITS.name, "Untitled project") || "Untitled project",
      description: str(raw.description, 1000),
      source: ["local","template","import","github"].includes(raw.source) ? raw.source : "local",
      sourceUrl: validHttpUrl(raw.sourceUrl, false),
      files, openFileIds: openFileIds.length ? openFileIds : (files[0] ? [files[0].id] : []),
      activeFileId: fileIds.has(raw.activeFileId) ? raw.activeFileId : (openFileIds[0] || (files[0] && files[0].id) || ""),
      checkpoints,
      config: {
        permissions: normalizePermissionRules(raw.config && typeof raw.config === "object" ? raw.config.permissions : raw.permissions),
        workspaceRoots: normalizeWorkspaceRoots(raw.config && typeof raw.config === "object" ? raw.config.workspaceRoots : raw.workspaceRoots),
        permissionMode: ["plan", "ask", "auto", "full"].includes(raw.config && raw.config.permissionMode) ? raw.config.permissionMode : "",
        intensity: ["eco", "balanced", "deep", "max"].includes(raw.config && raw.config.intensity) ? raw.config.intensity : ""
      },
      log: (() => { const logSeen = new Set(); return arr(raw.log, LIMITS.codeLog).map((entry) => entry && typeof entry === "object" ? {
        id: cleanId(entry.id, "code-log", logSeen), kind: str(entry.kind, 40, "info"),
        message: str(entry.message, 20000), createdAt: num(entry.createdAt, Date.now(), 0, 4102444800000)
      } : null).filter(Boolean); })(),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000),
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000)
    };
  }
  function normalizeCodeSnippet(raw, seen = new Set()) {
    if (!raw || typeof raw !== "object") return null;
    const body = str(raw.body, 50000);
    if (!body.trim()) return null;
    return { id: cleanId(raw.id, "snippet", seen), title: str(raw.title, 160, "Snippet") || "Snippet",
      language: str(raw.language, 40, "text") || "text", body, favorite: bool(raw.favorite),
      createdAt: num(raw.createdAt, Date.now(), 0, 4102444800000) };
  }
  function codeProjectTemplate(kind) {
    const templates = {
      web: { name: "Web App", description: "Dependency-free web application starter.", files: [
        { path: "index.html", content: "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n  <title>Web App</title>\n  <link rel=\"stylesheet\" href=\"style.css\">\n</head>\n<body>\n  <main>\n    <h1>Web App</h1>\n    <button id=\"action\" type=\"button\">Run</button>\n    <p id=\"output\" aria-live=\"polite\"></p>\n  </main>\n  <script src=\"app.js\" defer></script>\n</body>\n</html>\n" },
        { path: "style.css", content: ":root{color-scheme:dark;font-family:system-ui,sans-serif}\nbody{margin:0;background:#0b0b0f;color:#f7f3e8}\nmain{max-width:760px;margin:auto;padding:32px 20px}\nbutton{min-height:44px;padding:10px 18px;border-radius:12px}\n" },
        { path: "app.js", content: "\"use strict\";\nconst output = document.querySelector(\"#output\");\ndocument.querySelector(\"#action\").addEventListener(\"click\", () => {\n  output.textContent = \"Ready.\";\n});\n" },
        { path: "README.md", content: "# Web App\n\nOpen `index.html` through a local static server.\n" },
        { path: "tests/app.test.mjs", content: "import test from \"node:test\";\nimport assert from \"node:assert/strict\";\n\ntest(\"starter works\", () => assert.equal(1 + 1, 2));\n" }
      ]},
      node: { name: "Node Service", description: "Small Node.js service starter with tests.", files: [
        { path: "package.json", content: "{\n  \"name\": \"node-service\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": { \"start\": \"node src/index.js\", \"test\": \"node --test\" }\n}\n" },
        { path: "src/index.js", content: "export function greet(name = \"world\") {\n  return `Hello, ${name}.`;\n}\n\nif (import.meta.url === `file://${process.argv[1]}`) console.log(greet());\n" },
        { path: "tests/index.test.mjs", content: "import test from \"node:test\";\nimport assert from \"node:assert/strict\";\nimport { greet } from \"../src/index.js\";\n\ntest(\"greet\", () => assert.equal(greet(\"A.R.J\"), \"Hello, A.R.J.\"));\n" },
        { path: "README.md", content: "# Node Service\n\nRun `npm test`.\n" }
      ]},
      python: { name: "Python Tool", description: "Python command-line tool starter with tests.", files: [
        { path: "main.py", content: "def greet(name: str = \"world\") -> str:\n    return f\"Hello, {name}.\"\n\nif __name__ == \"__main__\":\n    print(greet())\n" },
        { path: "tests/test_main.py", content: "from main import greet\n\ndef test_greet():\n    assert greet(\"A.R.J\") == \"Hello, A.R.J.\"\n" },
        { path: "README.md", content: "# Python Tool\n\nRun `python main.py`.\n" }
      ]},
      blank: { name: "Untitled Project", description: "", files: [{ path: "README.md", content: "# Untitled Project\n" }] }
    };
    const template = templates[kind] || templates.blank;
    return normalizeCodeProject({ ...template, source: "template", files: template.files.map((file) => ({ ...file, draft: file.content })) });
  }
  function codeOutline(path, content) {
    const language = codeLanguage(path); const symbols = []; const lines = String(content || "").split(/\r?\n/).slice(0, 20000);
    const patterns = [
      /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
      /^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
      /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/,
      /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/,
      /^\s*(?:public|private|protected|static|final|\s)+[\w<>\[\]]+\s+([A-Za-z_]\w*)\s*\(/,
      /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
      /^\s*(?:pub\s+)?fn\s+([A-Za-z_]\w*)/,
      /^(#{1,6})\s+(.+)$/
    ];
    lines.forEach((line, index) => {
      for (const pattern of patterns) {
        const match = pattern.exec(line);
        if (match) { symbols.push({ name: (match[2] || match[1]).trim().slice(0, 160), line: index + 1, kind: language === "markdown" ? "heading" : "symbol" }); break; }
      }
    });
    return symbols.slice(0, 500);
  }
  function safeCodeRegex(query, options = {}) {
    const q = str(query, 500);
    if (options.regex && (q.length > 200 || /\([^)]*[+*][^)]*\)\s*[+*?]/.test(q) || /(\+\+|\*\*|\{\d+,\d*\}\s*[+*])/.test(q))) {
      throw new Error("Search pattern is too complex. Simplify the regular expression.");
    }
    try { return new RegExp(options.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options.caseSensitive ? "g" : "gi"); }
    catch { throw new Error("Search pattern is invalid."); }
  }
  function codeSearch(project, query, options = {}) {
    const clean = normalizeCodeProject(project); const q = str(query, 500);
    if (!clean || !q) return [];
    const regex = safeCodeRegex(q, options);
    const results = [];
    for (const file of clean.files) {
      const lines = file.draft.split(/\r?\n/);
      lines.forEach((line, index) => {
        regex.lastIndex = 0;
        if (regex.test(line.slice(0, 10000)) && results.length < 500) results.push({ fileId: file.id, path: file.path, line: index + 1, preview: line.trim().slice(0, 300) });
      });
      if (results.length >= 500) break;
    }
    return results;
  }
  function codeReplace(project, query, replacement, options = {}) {
    const clean = normalizeCodeProject(project); const q = str(query, 500);
    if (!clean || !q) return { project: clean, replacements: 0 };
    const regex = safeCodeRegex(q, options);
    let replacements = 0; let skippedFiles = 0;
    const replacementText = str(replacement, 10000);
    for (const file of clean.files) {
      if (options.fileId && file.id !== options.fileId) continue;
      let fileReplacements = 0;
      const next = file.draft.replace(regex, (...args) => {
        fileReplacements++;
        if (!options.regex) return replacementText;
        /* Standard $-substitution. The callback tail is
           (offset, string[, groups]), so indexing args by group number
           leaked the offset/whole string for $2/$3 when the pattern had
           fewer groups; $$, $&, $`, $' and two-digit groups were also
           mishandled. Unknown groups stay literal, as in String.replace. */
        const match = args[0];
        const groups = typeof args[args.length - 1] === "object" && args[args.length - 1] !== null ? args[args.length - 1] : null;
        const tail = groups ? 3 : 2;
        const captures = args.slice(1, args.length - tail);
        const offset = args[args.length - tail];
        const whole = args[args.length - tail + 1];
        return replacementText.replace(/\$(\$|&|`|'|<([^>]+)>|(\d{1,2}))/g, (token, kind, name, digits) => {
          if (kind === "$") return "$";
          if (kind === "&") return match;
          if (kind === "`") return whole.slice(0, offset);
          if (kind === "'") return whole.slice(offset + match.length);
          if (name !== undefined) return groups && name in groups ? String(groups[name] ?? "") : token;
          const two = Number(digits);
          if (digits.length === 2 && two >= 1 && two <= captures.length) return String(captures[two - 1] ?? "");
          const one = Number(digits[0]);
          if (one >= 1 && one <= captures.length) return String(captures[one - 1] ?? "") + digits.slice(1);
          return token;
        });
      });
      if (next.length > LIMITS.codeFileChars) { skippedFiles++; continue; }
      file.draft = next; replacements += fileReplacements;
    }
    clean.updatedAt = Date.now();
    return { project: clean, replacements, skippedFiles };
  }
  function diffLines(before, after, maxLines = 2000) {
    const aAll = String(before || "").split(/\r?\n/);
    const bAll = String(after || "").split(/\r?\n/);
    let prefix = 0;
    while (prefix < Math.min(aAll.length, bAll.length) && aAll[prefix] === bAll[prefix]) prefix++;
    let suffix = 0;
    while (suffix < Math.min(aAll.length, bAll.length) - prefix &&
      aAll[aAll.length - 1 - suffix] === bAll[bAll.length - 1 - suffix]) suffix++;
    const a = aAll.slice(prefix, aAll.length - suffix).slice(0, maxLines);
    const b = bAll.slice(prefix, bAll.length - suffix).slice(0, maxLines);
    const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i+1][j+1] + 1 : Math.max(dp[i+1][j], dp[i][j+1]);
    const rows = [];
    for (let k = 0; k < prefix; k++) rows.push({ type: "same", beforeLine: k + 1, afterLine: k + 1, text: aAll[k] });
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) rows.push({ type: "same", beforeLine: prefix + i + 1, afterLine: prefix + j + 1, text: a[i++] }), j++;
      else if (dp[i+1][j] >= dp[i][j+1]) rows.push({ type: "remove", beforeLine: prefix + i + 1, afterLine: null, text: a[i++] });
      else rows.push({ type: "add", beforeLine: null, afterLine: prefix + j + 1, text: b[j++] });
    }
    while (i < a.length) rows.push({ type: "remove", beforeLine: prefix + i + 1, afterLine: null, text: a[i++] });
    while (j < b.length) rows.push({ type: "add", beforeLine: null, afterLine: prefix + j + 1, text: b[j++] });
    for (let k = 0; k < suffix; k++) rows.push({ type: "same", beforeLine: aAll.length - suffix + k + 1, afterLine: bAll.length - suffix + k + 1, text: aAll[aAll.length - suffix + k] });
    return { rows, additions: rows.filter((r) => r.type === "add").length, removals: rows.filter((r) => r.type === "remove").length,
      truncated: (aAll.length - prefix - suffix) > maxLines || (bAll.length - prefix - suffix) > maxLines };
  }
  function extractCodeProposal(text) {
    const source = str(text, LIMITS.text);
    /* CRLF replies previously matched nothing (the pattern demanded a
       bare LF after the language), and a longer fence must not be closed
       by a shorter fence inside the content. */
    const lines = source.split(/\r\n|\r|\n/);
    const blocks = [];
    for (let i = 0; i < lines.length; i++) {
      const open = /^ {0,3}(`{3,}|~{3,})([^\s`~]*)\s*$/.exec(lines[i]);
      if (!open) continue;
      const marker = open[1][0]; const body = []; let closed = false;
      for (i++; i < lines.length; i++) {
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === marker && close[1].length >= open[1].length) { closed = true; break; }
        body.push(lines[i]);
      }
      if (closed) blocks.push({ language: open[2] || "text", content: body.join("\n") });
    }
    if (!blocks.length) return null;
    const largest = blocks.sort((a, b) => b.content.length - a.content.length)[0];
    return { language: largest.language, content: largest.content.slice(0, LIMITS.codeFileChars) };
  }
  /* ---- Coding agent reliability (1.2.1) ----
     Multi-file proposals, ranked context, static problems, test-output
     parsing, plan extraction, checkpoint diffs, run estimates, companion
     backoff, and shortcut resolution. All pure and bounded. */
  function bracketProblem(path, content) {
    const language = codeLanguage(path);
    if (!["javascript","typescript","java","kotlin","c","cpp","csharp","go","rust","php","swift","css","scss"].includes(language)) return null;
    const text = String(content || "").slice(0, LIMITS.codeFileChars);
    const stack = []; const pairs = { ")": "(", "]": "[", "}": "{" };
    let line = 1, i = 0;
    while (i < text.length) {
      const ch = text[i], next = text[i + 1] || "";
      if (ch === "\n") { line++; i++; continue; }
      if (ch === "/" && next === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
      if (ch === "/" && next === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i+1] === "/")) { if (text[i] === "\n") line++; i++; } i += 2; continue; }
      if (ch === '"' || ch === "'" || ch === "`") {
        const quote = ch; i++;
        while (i < text.length && text[i] !== quote) {
          if (text[i] === "\\") i++;
          else if (text[i] === "\n") { line++; if (quote !== "`") break; }
          i++;
        }
        i++; continue;
      }
      if ("([{".includes(ch)) stack.push({ ch, line });
      else if (")]}".includes(ch)) {
        const top = stack.pop();
        if (!top || top.ch !== pairs[ch]) return { line, message: `Unmatched closing "${ch}".` };
      }
      i++;
    }
    if (stack.length) return { line: stack[stack.length - 1].line, message: `Unclosed "${stack[stack.length - 1].ch}" opened on this line.` };
    return null;
  }
  function jsonProblem(content) {
    try { JSON.parse(String(content || "")); return null; }
    catch (error) {
      const match = /position (\d+)/i.exec(error.message || "");
      let line = 1;
      if (match) line = String(content || "").slice(0, Number(match[1])).split("\n").length;
      return { line, message: `Invalid JSON: ${str(error.message, 200)}` };
    }
  }
  function codeProblems(project) {
    const clean = normalizeCodeProject(project); if (!clean) return [];
    const problems = [];
    const push = (severity, path, line, message, kind) => { if (problems.length < 200) problems.push({ severity, path, line: line || 0, message: str(message, 300), kind }); };
    let hasTests = false;
    for (const file of clean.files) {
      if (/(^|\/)(tests?|__tests__|spec)\//i.test(file.path) || /\.(test|spec)\.[a-z]+$/i.test(file.path) || /^test_.*\.py$/i.test(file.path.split("/").pop())) hasTests = true;
      if (isSecretCodePath(file.path)) { push("warning", file.path, 0, "Secret-like file: excluded from AI context and exports.", "secret-path"); continue; }
      if (!file.draft.trim()) push("warning", file.path, 0, "File is empty.", "empty");
      if (file.language === "json" && file.draft.trim()) { const p = jsonProblem(file.draft); if (p) push("error", file.path, p.line, p.message, "json"); }
      const bracket = bracketProblem(file.path, file.draft);
      if (bracket) push("error", file.path, bracket.line, bracket.message, "brackets");
      if (redactCodeSecrets(file.draft) !== file.draft) push("warning", file.path, 0, "Contains secret-like text; it is redacted before AI context or export. Move real secrets out of the project.", "secret-content");
      const lines = file.draft.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].length > 600) { push("info", file.path, i + 1, `Very long line (${lines[i].length} chars); review for generated or minified content.`, "long-line"); break; }
      }
      if (/\b(TODO|FIXME|XXX)\b/.test(file.draft)) push("info", file.path, 0, "Contains TODO/FIXME markers.", "todo");
    }
    const pkg = clean.files.find((f) => f.path === "package.json");
    if (pkg) {
      try { const scripts = JSON.parse(pkg.draft).scripts || {}; if (!scripts.test) push("info", "package.json", 0, "No test script declared; add one so verification is one command.", "no-test-script"); }
      catch { /* JSON error already reported. */ }
    }
    if (clean.files.length > 1 && !hasTests) push("info", "", 0, "No test files detected. Generate tests before large refactors.", "no-tests");
    const rank = { error: 0, warning: 1, info: 2 };
    return problems.sort((a, b) => rank[a.severity] - rank[b.severity] || a.path.localeCompare(b.path) || a.line - b.line);
  }
  function proposalPathFromLine(line) {
    const text = String(line || "").trim().replace(/^#{1,6}\s+/, "").replace(/^\*\*(.+)\*\*$/, "$1").replace(/^`([^`]+)`$/, "$1");
    const labeled = /^(?:file|path)\s*:\s*`?([^`\s]+)`?\s*$/i.exec(text);
    const candidate = labeled ? labeled[1] : (/^[A-Za-z0-9_@][\w@./-]*\.[A-Za-z0-9]{1,12}$/.test(text) && text.includes("/") ? text : "");
    return candidate ? normalizeCodePath(candidate) : "";
  }
  function parseCodeProposals(text, options = {}) {
    const source = str(text, LIMITS.text);
    const lines = source.split(/\r\n|\r|\n/);
    const eol = source.includes("\r\n") ? "\r\n" : "\n";
    const files = []; const rejected = []; const seen = new Set();
    /* Existing paths (options.existingPaths or options.project) let a
       proposal that differs only by case target the real file instead of
       creating a case-duplicate that normalize later deletes. */
    const existingByLower = new Map();
    const existingList = Array.isArray(options.existingPaths) ? options.existingPaths
      : options.project && Array.isArray(options.project.files) ? options.project.files.map((f) => f && f.path) : [];
    for (const item of existingList.slice(0, 5000)) {
      const normalized = normalizeCodePath(item);
      if (normalized) existingByLower.set(normalized.toLowerCase(), normalized);
    }
    const canonical = (path) => existingByLower.get(String(path || "").toLowerCase()) || path;
    let pendingPath = ""; let pendingAge = 0; let truncatedFence = false;
    for (let i = 0; i < lines.length; i++) {
      const fence = /^ {0,3}(`{3,}|~{3,})([^\s`~]*)\s*(.*)$/.exec(lines[i]);
      if (!fence) {
        const p = proposalPathFromLine(lines[i]);
        if (p) { pendingPath = p; pendingAge = 0; }
        else if (pendingPath) {
          /* A label only binds to a fence that follows it closely. It used
             to survive arbitrary prose/headings and then mislabel an
             unrelated example block much later in the reply. */
          pendingAge++;
          if (pendingAge > 2 || /^#{1,6}\s/.test(lines[i].trim())) pendingPath = "";
        }
        continue;
      }
      const info = `${fence[2]} ${fence[3]}`.trim();
      const infoPathMatch = /(?:path|file)\s*=\s*"?([^\s"]+)"?/i.exec(info)
        || /^([A-Za-z0-9_@][\w@./-]*\.[A-Za-z0-9]{1,12})$/.exec(fence[2])
        || /^[A-Za-z0-9_-]+\s+([A-Za-z0-9_@][\w@./-]*\.[A-Za-z0-9]{1,12})$/.exec(info);
      const body = []; let closed = false; i++;
      for (; i < lines.length; i++) {
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === fence[1][0] && close[1].length >= fence[1].length) { closed = true; break; }
        body.push(lines[i]);
      }
      const rawPath = normalizeCodePath(infoPathMatch ? infoPathMatch[1] : pendingPath);
      const path = rawPath ? canonical(rawPath) : "";
      pendingPath = ""; pendingAge = 0;
      if (!closed) { truncatedFence = true; rejected.push({ path: path || "(unlabeled)", reason: "Code block was truncated (no closing fence); partial files are never applied." }); break; }
      const content = body.join(eol);
      if (!path) { files.push({ path: "", language: fence[2] || "text", content: content.slice(0, LIMITS.codeFileChars), unlabeled: true }); continue; }
      if (isSecretCodePath(path)) { rejected.push({ path, reason: "Secret-like path is never written by AI proposals." }); continue; }
      if (!isCodeTextPath(path)) { rejected.push({ path, reason: "Unsupported file type for Code Studio." }); continue; }
      if (seen.has(path.toLowerCase())) { rejected.push({ path, reason: "Duplicate path in the same proposal; only the first copy is kept." }); continue; }
      if (!content.trim()) { rejected.push({ path, reason: "Empty file content." }); continue; }
      if (content.length > LIMITS.codeFileChars) { rejected.push({ path, reason: "File exceeds the Code Studio size limit." }); continue; }
      seen.add(path.toLowerCase());
      files.push({ path, language: codeLanguage(path), content,
        ...(rawPath !== path ? { proposedPath: rawPath } : {}) });
      if (files.length >= 30) { rejected.push({ path: "(more files)", reason: "Proposal capped at 30 files per review." }); break; }
    }
    const unlabeled = files.filter((f) => f.unlabeled);
    const labeled = files.filter((f) => !f.unlabeled);
    if (unlabeled.length && !labeled.length && unlabeled.length === 1) {
      const fallback = canonical(normalizeCodePath(options.defaultPath || ""));
      if (fallback && !isSecretCodePath(fallback) && isCodeTextPath(fallback)) {
        return { files: [{ path: fallback, language: codeLanguage(fallback), content: unlabeled[0].content }], rejected, truncatedFence };
      }
      rejected.push({ path: "(unlabeled)", reason: "Code block has no file path and no default target." });
      return { files: [], rejected, truncatedFence };
    }
    for (const item of unlabeled) rejected.push({ path: "(unlabeled)", reason: "Unlabeled code block in a multi-file reply is ambiguous and was skipped." });
    return { files: labeled, rejected, truncatedFence };
  }
  function validateCodeProposal(project, proposalFiles) {
    const clean = normalizeCodeProject(project);
    const seenPaths = new Set();
    return arr(proposalFiles, 30).map((item) => {
      const proposedPath = normalizeCodePath(item && item.path);
      const existingEarly = clean && proposedPath
        ? clean.files.find((f) => f.path.toLowerCase() === proposedPath.toLowerCase()) : null;
      /* Report the existing file's exact-case path as the target: applying
         the proposed case would create a duplicate file that a later
         normalize silently deletes. */
      const path = existingEarly ? existingEarly.path : proposedPath;
      const content = str(item && item.content, LIMITS.codeFileChars);
      const existing = clean ? clean.files.find((f) => f.path.toLowerCase() === path.toLowerCase()) : null;
      const base = existing ? existing.draft : "";
      const diff = diffLines(base, content);
      const warnings = []; const errors = [];
      if (!path || isSecretCodePath(path) || !isCodeTextPath(path)) errors.push("Unsafe or unsupported path.");
      if (proposedPath && path !== proposedPath) warnings.push(`Path case differs from the existing file; this targets ${path}.`);
      if (path && seenPaths.has(path.toLowerCase())) errors.push("Duplicate path in the same proposal.");
      if (path) seenPaths.add(path.toLowerCase());
      if (!content.trim()) errors.push("Empty content.");
      if (content === base) warnings.push("Identical to the current draft; applying changes nothing.");
      if (base.length > 2000 && content.length < base.length * 0.5) warnings.push(`New content is ${Math.round((1 - content.length / base.length) * 100)}% smaller than the current file. Check for a truncated or placeholder reply before applying.`);
      if (/(\.\.\.\s*(existing|rest of|unchanged|previous)|rest of (the )?(code|file)|existing code (here|unchanged)|TODO:?\s*implement|placeholder)/i.test(content)) warnings.push("Contains placeholder or elision text; the model may not have returned the complete file.");
      if (redactCodeSecrets(content) !== content) warnings.push("Contains secret-like text. Do not apply real secrets into the project.");
      if (codeLanguage(path) === "json" && content.trim()) { const p = jsonProblem(content); if (p) errors.push(p.message); }
      const bracket = bracketProblem(path, content);
      if (bracket) warnings.push(`Possible syntax problem at line ${bracket.line}: ${bracket.message}`);
      return { path, proposedPath, exists: Boolean(existing), additions: diff.additions, removals: diff.removals, warnings, errors };
    });
  }
  function diffHunks(rows, context = 3) {
    const list = Array.isArray(rows) ? rows : [];
    const keep = new Set();
    list.forEach((row, index) => {
      if (row.type !== "same") for (let k = Math.max(0, index - context); k <= Math.min(list.length - 1, index + context); k++) keep.add(k);
    });
    if (!keep.size) return list.length ? [{ hiddenBefore: 0, rows: list.slice(0, context * 2 + 1) }] : [];
    const hunks = []; let current = null; let hidden = 0;
    list.forEach((row, index) => {
      if (keep.has(index)) {
        if (!current) { current = { hiddenBefore: hidden, rows: [] }; hunks.push(current); hidden = 0; }
        current.rows.push(row);
      } else { current = null; hidden++; }
    });
    return hunks;
  }
  function rankCodeContextFiles(project, activeFileId, query = "") {
    const clean = normalizeCodeProject(project); if (!clean) return [];
    const active = clean.files.find((f) => f.id === activeFileId) || clean.files[0];
    const q = String(query || "").toLowerCase();
    const activeStem = active ? active.path.split("/").pop().replace(/\.[^.]+$/, "").toLowerCase() : "";
    const referrers = clean.files.filter((f) => f.id === (active && active.id) || clean.openFileIds.includes(f.id));
    return clean.files.filter((f) => !isSecretCodePath(f.path)).map((file) => {
      let score = 0; const reasons = [];
      const base = file.path.split("/").pop().toLowerCase();
      const stem = base.replace(/\.[^.]+$/, "");
      if (active && file.id === active.id) { score += 100; reasons.push("active file"); }
      if (clean.openFileIds.includes(file.id)) { score += 40; reasons.push("open tab"); }
      if (file.draft !== file.content) { score += 25; reasons.push("unsaved draft"); }
      if (q && (q.includes(file.path.toLowerCase()) || q.includes(base))) { score += 60; reasons.push("named in task"); }
      else if (q && stem.length > 2 && q.includes(stem)) { score += 20; reasons.push("task keyword"); }
      if (active && file.id !== active.id && referrers.some((r) => {
        const text = r.draft.toLowerCase();
        return text.includes(file.path.toLowerCase()) || text.includes(`/${stem}`) || text.includes(`"${stem}"`) || text.includes(`'${stem}'`) || text.includes(`./${stem}`) || text.includes(`../${stem}`);
      })) { score += 35; reasons.push("referenced by active/open files"); }
      if (activeStem && stem !== activeStem && stem.includes(activeStem) && /(test|spec)/.test(file.path.toLowerCase())) { score += 30; reasons.push("test counterpart"); }
      if (["package.json","cargo.toml","go.mod","pyproject.toml","readme.md"].includes(base)) { score += 10; reasons.push("project config"); }
      return { file, score, reasons };
    }).sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path));
  }
  function exactCodeEdit(content, oldText, newText, options = {}) {
    const source = String(content ?? "");
    const find = String(oldText ?? "");
    const replacement = String(newText ?? "");
    if (!find) throw new Error("Exact edit needs a non-empty oldText copied exactly from the file.");
    if (find.length > LIMITS.codeFileChars || replacement.length > LIMITS.codeFileChars) {
      throw new Error("Exact edit text exceeds the Code Studio size limit.");
    }
    let count = 0; let index = source.indexOf(find);
    while (index !== -1) { count++; index = source.indexOf(find, index + find.length); }
    if (count === 0) throw new Error("oldText was not found exactly. Read the file again and copy the current text, including whitespace.");
    if (count > 1 && !options.replaceAll) {
      throw new Error(`oldText matches ${count} places. Add surrounding context to make it unique, or set replaceAll.`);
    }
    const next = options.replaceAll ? source.split(find).join(replacement)
      : source.slice(0, source.indexOf(find)) + replacement + source.slice(source.indexOf(find) + find.length);
    if (next.length > LIMITS.codeFileChars) throw new Error("Edited file would exceed the Code Studio size limit.");
    return { content: next, replacements: options.replaceAll ? count : 1 };
  }
  function parseCodingPlan(text) {
    const steps = [];
    let inFence = null;
    let expectedNumber = null;
    for (const rawLine of String(text || "").split(/\r\n|\r|\n/)) {
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(rawLine);
      if (fence) {
        if (!inFence) inFence = fence[1];
        else if (fence[1][0] === inFence[0] && fence[1].length >= inFence.length) inFence = null;
        continue;
      }
      /* List items inside code blocks are code, not plan steps. */
      if (inFence) continue;
      const match = /^\s*(?:(\d{1,2})[.)]|[-*\u2022])\s+(?:\[([ xX])\]\s*)?(.+)$/.exec(rawLine);
      if (!match) continue;
      if (match[1] !== undefined) {
        const number = Number(match[1]);
        /* A numbered plan runs 1, 2, 3...; a lone "2024. ..." or a jump
           is prose, not a step. A restart at 1 begins a new list. */
        if (expectedNumber === null && number !== 1 && steps.length) continue;
        if (expectedNumber !== null && number !== expectedNumber && number !== 1) continue;
        expectedNumber = number + 1;
      }
      const title = match[3].replace(/\*\*/g, "").replace(/`/g, "").trim().slice(0, 300);
      if (title.length < 3) continue;
      if (/^(plan|steps?|summary|notes?)\s*:?$/i.test(title)) continue;
      steps.push({ title, done: match[2] !== undefined && /[xX]/.test(match[2]) });
      if (steps.length >= 30) break;
    }
    return steps;
  }
  function parseTestOutput(text, project = null) {
    const source = str(text, 200000);
    const clean = project ? normalizeCodeProject(project) : null;
    const failures = []; const seen = new Set();
    const resolvePath = (raw) => {
      const normalized = normalizeCodePath(String(raw || "").replace(/^\.\//, ""));
      if (!clean || !normalized) return normalized;
      const hit = clean.files.find((f) => f.path.toLowerCase() === normalized.toLowerCase())
        || clean.files.find((f) => normalized.toLowerCase().endsWith("/" + f.path.toLowerCase()))
        || clean.files.find((f) => f.path.toLowerCase().endsWith("/" + normalized.toLowerCase()));
      return hit ? hit.path : normalized;
    };
    const push = (path, line, message) => {
      const key = `${path}:${line}:${message}`.slice(0, 300);
      if (seen.has(key) || failures.length >= 100) return;
      seen.add(key);
      failures.push({ path: resolvePath(path), line: Number(line) || 0, message: str(message, 300) });
    };
    for (const rawLine of source.split(/\r\n|\r|\n/)) {
      const line = rawLine.replace(/\x1b\[[0-9;]*m/g, "").trim();
      if (!line) continue;
      let match = /^FAILED\s+(\S+?)(?:::(\S+))?(?:\s+-\s+(.+))?$/.exec(line);
      if (match && /[./]/.test(match[1])) { push(match[1], 0, `Failed test ${match[2] || ""} ${match[3] || ""}`.trim()); continue; }
      match = /^(?:\u2716|\u00d7|not ok \d+ -?)\s*(.+)$/.exec(line);
      if (match && !/^failing tests?:?$/i.test(match[1].trim())) { push("", 0, `Failing test: ${match[1]}`); continue; }
      match = /([A-Za-z0-9_@./-]+\.[A-Za-z0-9]{1,12})[:(](\d+)(?:[:,](\d+))?\)?\s*[-:]?\s*(.*)$/.exec(line);
      if (match) {
        /* The error signal must be in the message after the location (or
           the line must start with it). Merely mentioning "error" anywhere
           flagged source lines like "const errorHandler = 1" and prose
           like "no errors in src/a.js:10" as failures. */
        const message = match[4] || "";
        const signal = /(^|\b)(error|fail(ed|ure)?|assert(ion)?(error)?|exception|expected|undefined|not defined|cannot|typeerror|referenceerror|syntaxerror|panic|fatal)\b/i;
        const negated = /\b(no|0|zero|without)\s+(errors?|failures?)\b/i.test(line);
        if (!negated && (signal.test(message) || /^(error|fail|fatal|panic)\s*:/i.test(line))) {
          push(match[1], match[2], message || line);
        }
      }
    }
    /* Summary counts: take the last summary in the output, and recognize
       mocha-style "10 passing / 2 failing" and "passing: 10" too; the old
       patterns missed those and then reported clean from the word "pass"
       inside "passing". */
    const lastCount = (patterns) => {
      let value = null;
      for (const pattern of patterns) {
        for (const m of source.matchAll(pattern)) value = Number(m[1]);
      }
      return value;
    };
    const passed = lastCount([/(\d+)\s+passed\b/gi, /(\d+)\s+passing\b/gi,
      /\bpassing\s*:\s*(\d+)/gi, /(?:\u2139\s*)?\bpass\s+(\d+)\b/gi]);
    const failed = lastCount([/(\d+)\s+failed\b/gi, /(\d+)\s+failing\b/gi,
      /\bfailing\s*:\s*(\d+)/gi, /(?:\u2139\s*)?\bfail\s+(\d+)\b/gi]);
    const explicitClean = (passed !== null && passed > 0) || /\b(all tests? passed|tests? (passed|successful)|build (succeeded|successful)|0 failures?)\b/i.test(source);
    return { failures, passed, failed,
      clean: failures.length === 0 && (failed === 0 || (failed === null && explicitClean)) && explicitClean };
  }
  function checkpointDiff(project, checkpoint) {
    const clean = normalizeCodeProject(project); if (!clean || !checkpoint || !Array.isArray(checkpoint.files)) return { changed: [], added: [], removed: [], unchanged: 0 };
    const current = new Map(clean.files.filter((f) => !isSecretCodePath(f.path)).map((f) => [f.path.toLowerCase(), f]));
    const saved = new Map(checkpoint.files.map((f) => [String(f.path).toLowerCase(), f]));
    const changed = [], added = [], removed = []; let unchanged = 0;
    for (const [key, file] of saved) {
      const now = current.get(key);
      if (!now) removed.push(file.path);
      else if (now.draft !== file.content) { const d = diffLines(file.content, now.draft); changed.push({ path: file.path, additions: d.additions, removals: d.removals }); }
      else unchanged++;
    }
    for (const [key, file] of current) if (!saved.has(key)) added.push(file.path);
    return { changed, added, removed, unchanged };
  }
  function runEstimate(options = {}) {
    const intensity = WORK_INTENSITIES[normalizeIntensity(options.intensity)];
    const provider = options.provider || {};
    const promptTokens = estimateTokens(options.prompt || "");
    const historyTokens = Math.max(0, Math.round(Number(options.historyTokens) || 0));
    const attachmentTokens = Math.max(0, Math.round(Number(options.attachmentTokens) || 0));
    const inputTokens = promptTokens + historyTokens + attachmentTokens;
    const maxOutputTokens = Math.min(provider.maxOutputTokens || provider.maxTokens || intensity.maxTokensCap, intensity.maxTokensCap);
    const contextTokens = provider.contextTokens || 128000;
    const reasoningLevel = normalizeReasoningLevel(options.reasoningLevel);
    return { intensity: intensity.id, label: intensity.label, promptTokens, historyTokens, attachmentTokens,
      inputTokens, maxOutputTokens, contextTokens, toolRounds: intensity.toolRounds, timeoutMs: intensity.timeoutMs,
      verification: intensity.verification, reasoningLevel,
      costWarning: intensity.costWarning || (reasoningLevel === "max" ? "Max reasoning is the slowest and most expensive setting." : ""),
      overContext: inputTokens > contextTokens, nearContext: inputTokens > contextTokens * 0.8 };
  }
  function companionPollDelay(failures = 0) {
    const n = Math.max(0, Math.min(10, Math.floor(Number(failures) || 0)));
    return Math.min(60000, 5000 * (2 ** n));
  }
  const KEYBOARD_SHORTCUTS = Object.freeze([
    { id: "new-chat", keys: "Ctrl/Cmd+Shift+O", label: "New chat" },
    { id: "focus-search", keys: "Ctrl/Cmd+K", label: "Focus chat search" },
    { id: "settings", keys: "Ctrl/Cmd+,", label: "Open Settings" },
    { id: "shortcuts-help", keys: "Ctrl/Cmd+? or ?", label: "Keyboard shortcuts and guide" },
    { id: "go-chat", keys: "Alt+1", label: "Go to Chat" },
    { id: "go-code", keys: "Alt+2", label: "Go to Code Studio" },
    { id: "go-companion", keys: "Alt+3", label: "Go to Companion" },
    { id: "code-save", keys: "Ctrl/Cmd+S", label: "Save all code files (Code Studio)" },
    { id: "code-quick-open", keys: "Ctrl/Cmd+P", label: "Quick open file (Code Studio)" },
    { id: "code-tools", keys: "Ctrl/Cmd+`", label: "Code Studio tools panel" },
    { id: "code-comment", keys: "Ctrl/Cmd+/", label: "Toggle line comment (editor)" },
    { id: "code-duplicate", keys: "Ctrl/Cmd+D", label: "Duplicate line (editor)" },
    { id: "code-move-line", keys: "Alt+Arrow Up/Down", label: "Move line (editor)" },
    { id: "send", keys: "Enter", label: "Send message (composer)" },
    { id: "newline", keys: "Shift+Enter", label: "New line (composer)" },
    { id: "escape", keys: "Escape", label: "Close dialog, drawer, or blur editor" }
  ]);
  function resolveShortcut(event, context = {}) {
    if (!event || context.modalOpen) return null;
    const key = String(event.key || "");
    const lower = key.toLowerCase();
    const mod = Boolean(event.ctrlKey || event.metaKey);
    if (mod && event.shiftKey && lower === "o") return "new-chat";
    if (mod && !event.altKey && lower === "k") return "focus-search";
    if (mod && key === ",") return "settings";
    if (mod && (key === "?" || (event.shiftKey && key === "/"))) return "shortcuts-help";
    if (context.typing) return null;
    if (key === "?" && !mod && !event.altKey) return "shortcuts-help";
    if (event.altKey && !mod && key === "1") return "go-chat";
    if (event.altKey && !mod && key === "2") return "go-code";
    if (event.altKey && !mod && key === "3") return "go-companion";
    return null;
  }
  function redactCodeSecrets(text) {
    const keyName = "[\\w-]{0,40}(?:api[_ -]?key|apikey|access[_-]?token|accesstoken|auth[_-]?token|refresh[_-]?token|client[_-]?secret|clientsecret|private[_-]?key|password|passwd|pwd|secret|credential|token)[\\w-]{0,40}";
    return String(text || "")
      .replace(/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted-secret]")
      .replace(/https?:\/\/[^\s"']*(?:webhook|hooks\.)[^\s"']*/gi, "[redacted-secret]")
      .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[redacted-secret]")
      .replace(/\bya29\.[0-9A-Za-z_-]{10,}\b/g, "[redacted-secret]")
      .replace(/\b(sk-ant-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{30,}|dop_v1_[A-Za-z0-9]{32,})\b/g, "[redacted-secret]")
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, "[redacted-secret]")
      .replace(/(Authorization\s*[:=]\s*(?:Bearer|Basic|Token)\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[redacted-secret]")
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted-secret]")
      .replace(/((?:cookie|set-cookie)\s*[:=]\s*)[^\r\n]+/gi, "$1[redacted-secret]")
      .replace(/((?:x-api-key|api-key)\s*[:=]\s*)[^\s"',;}\]]{6,}/gi, "$1[redacted-secret]")
      .replace(/([a-z][a-z0-9+.-]{0,31}:\/\/[^:\s/@]+:).+(@[^@\s/]+(?:\/|\s|$))/gi, "$1[redacted-secret]$2")
      .replace(/([?&](?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth|authorization|code|key|password|passwd|pwd|secret|session|sig|signature|token)=)[^&\s]+/gi, "$1[redacted-secret]")
      .replace(/((?:x-auth-token|x-access-token|private-token)\s*[:=]\s*)[^\s"',;}\]]+/gi, "$1[redacted-secret]")
      .replace(new RegExp(`(["']?${keyName}["']?\\s*[:=]\\s*)(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')`, "gi"), "$1\"[redacted-secret]\"")
      .replace(new RegExp(`(["']?${keyName}["']?\\s*[:=]\\s*)[^\\s"',;}\\]]{6,}`, "gi"), "$1[redacted-secret]");
  }
  function codeContext(project, activeFileId, mode = "active", maxChars = 60000, query = "") {
    const clean = normalizeCodeProject(project); if (!clean) return "";
    const ranked = rankCodeContextFiles(clean, activeFileId, query);
    const active = clean.files.find((f) => f.id === activeFileId) || clean.files[0];
    let chosen;
    if (mode === "project") chosen = ranked;
    else if (mode === "open") chosen = ranked.filter((item) => clean.openFileIds.includes(item.file.id) || (active && item.file.id === active.id));
    else chosen = ranked.filter((item, index) => (active && item.file.id === active.id) || (index < 6 && item.score >= 30));
    if (!chosen.length && active && !isSecretCodePath(active.path)) chosen = [{ file: active, score: 100, reasons: ["active file"] }];
    let output = `Project: ${clean.name}\nFiles (secret files excluded from content):\n${clean.files.map((f) => `- ${f.path}${isSecretCodePath(f.path) ? " (secret file excluded)" : ""}`).join("\n")}\n`;
    const included = [];
    /* Anti-starvation: one huge file must not eat the whole budget.
       Cap each file's share and reserve room for outline/omitted
       notes for the files beyond the cap. */
    const perFileCap = chosen.length > 1
      ? Math.max(3000, Math.floor((maxChars - output.length) / Math.min(chosen.length, 6)))
      : maxChars;
    const noteReserve = chosen.length > 1 ? Math.min(4000, Math.max(600, chosen.length * 160)) : 0;
    for (const item of chosen) {
      const file = item.file;
      const header = `\n--- ${file.path} (${file.language}; included: ${item.reasons.join(", ") || "project context"}) ---\n`;
      const body = redactCodeSecrets(file.draft);
      if (body.length <= perFileCap && output.length + header.length + body.length + 1 + noteReserve <= maxChars) { output += header + body + "\n"; included.push(file.path); continue; }
      const room = Math.min(perFileCap, maxChars - output.length - header.length - 120 - noteReserve);
      if (room > 800) {
        const head = Math.floor(room * 0.7), tail = room - head;
        output += header + body.slice(0, head) + `\n... [${file.path} truncated in the middle for the context limit; ask for this file directly if the missing part matters] ...\n` + body.slice(-tail) + "\n";
        included.push(file.path + " (truncated)");
      } else {
        const outline = codeOutline(file.path, file.draft).slice(0, 40).map((s) => `${s.name} (line ${s.line})`).join(", ");
        const note = `\n--- ${file.path} outline only (context limit) ---\n${outline || "No symbols detected."}\n`;
        if (output.length + note.length <= maxChars) { output += note; included.push(file.path + " (outline)"); }
      }
      if (output.length >= maxChars - 200) break;
    }
    const skipped = ranked.filter((item) => !included.some((p) => p.startsWith(item.file.path))).map((item) => item.file.path);
    if (skipped.length) {
      const note = `\nNot included in full (request by path if needed): ${skipped.slice(0, 60).join(", ")}${skipped.length > 60 ? ` and ${skipped.length - 60} more` : ""}\n`;
      if (output.length + note.length <= maxChars) output += note;
    }
    return output.slice(0, maxChars);
  }
  function commandRisk(command) {
    /* Strip quote/backslash obfuscation (r''m, r\m) before matching. */
    const text = String(command || "").trim().replace(/(?<=[a-z])['"\\]+|['"\\]+(?=[a-z])/gi, "").replace(/\s+/g, " ");
    if (!text) return { level: "unknown", reasons: ["Command is empty."] };
    const rules = [
      [/\b(rm\s+-[a-z]*r[a-z]*f|rm\s+-[a-z]*f[a-z]*r|rm\s+--recursive|mkfs|wipefs|shred\b|dd\s+(if|of)=|>\s*\/dev\/(sd|nvme|hd)|format\s+[a-z]:|del\s+\/[sq]|remove-item\b.*-(recurse|force)|rd\s+\/s|find\s+\S+\s+.*-delete|shutdown\b|reboot\b|docker\s+system\s+prune|kubectl\s+delete|terraform\s+destroy|aws\s+s3\s+(rm|rb)\b.*--recursive|drop\s+(table|database)|truncate\s+table)/i, "Destructive filesystem operation."],
      [/\b(sudo|chmod\s+(-R\s+)?777|chown\s+-R|reg\s+delete|net\s+user\b.*\/add|sc\s+delete|taskkill\s+\/f|kill\s+-9\s+-1|history\s+-c)\b/i, "Elevated or broad permission change."],
      [/\b(curl|wget|invoke-webrequest|iwr|certutil|bitsadmin)\b.*(\|\s*(sudo\s+)?(sh|bash|zsh|powershell|pwsh|python3?|node|perl|ruby)|-urlcache|\/transfer)/i, "Downloads and executes remote code."],
      [/\b(base64\s+(-d|--decode)|openssl\s+enc\s+-d)\b.*\|\s*(sh|bash|zsh|powershell|pwsh)/i, "Decodes and executes hidden code."],
      [/\b(powershell|pwsh)\b.*-(enc|encodedcommand|e)\s/i, "Runs encoded PowerShell code."],
      [/\b(invoke-expression|iex)\b/i, "Executes code from a string."],
      [/:\(\)\s*\{.*\|.*&.*\}\s*;\s*:/, "Fork bomb pattern."],
      [/\bgit\s+(push|reset\s+--hard|clean\s+-f)/i, "Can publish or discard repository work."],
      [/\b(npm|pnpm|yarn|pip|gem|cargo)\s+(install|add)\b/i, "Installs third-party code."],
      [/\b(deploy|publish|release)\b/i, "May publish or deploy software."],
      [/\b(rm\s+-[a-z]*[rf]|unlink\b|mv\s+\S+\s+\/dev\/null|chmod\s+(-R\s+)?[0-7]{3,4}|chown\b|mount\b|umount\b|iptables\b|ufw\b|systemctl\s+(stop|disable|mask)|service\s+\S+\s+stop)/i, "Changes files, permissions, mounts, firewall, or services."],
      [/\b(env|printenv|cat\s+.*\.env|cat\s+.*id_rsa|security\s+find-generic-password|keychain)\b/i, "May expose secrets or environment values."],
      [/\b(ssh|scp|rsync|nc|netcat|socat)\b/i, "Opens a network or remote-access channel."]
    ];
    const reasons = rules.filter(([pattern]) => pattern.test(text)).map(([, reason]) => reason);
    return { level: reasons.length ? (reasons.some((r) => /Destructive|remote code/.test(r)) ? "critical" : "high") : "normal", reasons };
  }
  function commandPlan(project, goal = "") {
    const clean = normalizeCodeProject(project); if (!clean) return [];
    const paths = new Set(clean.files.map((f) => f.path));
    const steps = [];
    const add = (title, command, purpose) => steps.push({ title, command, purpose, risk: commandRisk(command) });
    if (paths.has("package.json")) {
      let scripts = {};
      try { scripts = JSON.parse(clean.files.find((f) => f.path === "package.json").draft).scripts || {}; } catch { /* Invalid package file is reported by editor. */ }
      // No install suggestion: installs fetch/run remote code and the desktop runner blocks them.
      if (scripts.test) add("Run tests", "npm test", "Run the project test script.");
      if (scripts.build) add("Build", "npm run build", "Run the project build script.");
      if (scripts.start) add("Start", "npm start", "Start the project locally.");
      if (scripts.lint) add("Lint", "npm run lint", "Run static checks.");
    }
    if ([...paths].some((p) => p.endsWith(".py"))) { add("Run Python tests", "python -m pytest", "Run Python tests if pytest is installed."); add("Compile check", "python -m compileall .", "Check Python syntax without running the app."); }
    if (paths.has("Cargo.toml")) { add("Rust tests", "cargo test", "Compile and run Rust tests."); add("Rust build", "cargo build --release", "Build an optimized Rust binary."); }
    if (paths.has("go.mod")) { add("Go tests", "go test ./...", "Run all Go package tests."); add("Go vet", "go vet ./...", "Run Go static checks."); }
    if (!steps.length) add("Inspect project", "git status --short", "Review local changes before choosing a build command.");
    if (goal) steps.unshift({ title: "Goal", command: "", purpose: str(goal, 1000), risk: commandRisk("") });
    return steps.slice(0, 30);
  }
  function parseGitHubRepoUrl(value) {
    try {
      const url = new URL(str(value, 2048));
      if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") throw new Error("Enter a public https://github.com/owner/repository URL.");
      const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      if (parts.length < 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+$/.test(parts[1].replace(/\.git$/, "")) || [".", ".."].includes(parts[0]) || [".", "..", ""].includes(parts[1].replace(/\.git$/, ""))) throw new Error("GitHub owner or repository name is invalid.");
      let branch = "HEAD", path = "";
      if (parts[2] === "tree" || parts[2] === "blob") { branch = parts[3] || "HEAD"; path = parts.slice(4).join("/"); }
      if (!/^[A-Za-z0-9_.\/-]+$/.test(branch) || branch.includes("..")) throw new Error("GitHub branch is invalid.");
      return { owner: parts[0], repo: parts[1].replace(/\.git$/, ""), branch, path: normalizeCodePath(path),
        apiTreeUrl: `https://api.github.com/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1].replace(/\.git$/, ""))}/git/trees/${encodeURIComponent(branch)}?recursive=1` };
    } catch (error) { throw error instanceof Error && /GitHub|Enter/.test(error.message) ? error : new Error("Enter a public https://github.com/owner/repository URL."); }
  }
  function selectGitHubTree(tree, basePath = "") {
    const entries = Array.isArray(tree) ? tree : [];
    const prefix = basePath ? `${basePath.replace(/\/$/, "")}/` : "";
    let total = 0; const selected = []; const seenPaths = new Set();
    for (const entry of entries.slice(0, 20000)) {
      if (!entry || entry.type !== "blob") continue;
      const path = normalizeCodePath(entry.path);
      const size = Number(entry.size) || 0;
      if (!path || size < 0 || seenPaths.has(path.toLowerCase()) || (prefix && !path.startsWith(prefix)) || !isCodeTextPath(path) || isSecretCodePath(path)) continue;
      seenPaths.add(path.toLowerCase());
      if (size > LIMITS.codeFileChars || total + size > LIMITS.codeProjectChars) continue;
      total += size; selected.push({ path: prefix ? path.slice(prefix.length) : path, sourcePath: path, size, sha: str(entry.sha, 100) });
      if (selected.length >= LIMITS.codeFilesPerProject) break;
    }
    return selected;
  }
  function exportCodeProject(project) {
    const clean = normalizeCodeProject(project);
    if (!clean) throw new Error("Project is invalid.");
    return { app: "AgentForge", type: "code-project", version: 1, exportedAt: new Date().toISOString(),
      project: { ...clean, loadReport: undefined, checkpoints: [], log: [], config: { permissions: clean.config.permissions, workspaceRoots: [] }, files: clean.files.filter((f) => !isSecretCodePath(f.path)).map((f) => ({ path: f.path, content: redactCodeSecrets(f.draft) })) } };
  }
  function parseCodeProjectImport(text) {
    if (typeof text !== "string" || text.length > LIMITS.importBytes) throw new Error("Project import is too large.");
    let parsed; try { parsed = JSON.parse(text); } catch { throw new Error("Project import is not valid JSON."); }
    const raw = parsed && parsed.type === "code-project" ? parsed.project : parsed;
    const project = normalizeCodeProject(raw);
    if (!project || !project.files.length) throw new Error("Project import contains no supported text files.");
    project.id = id("code-project"); project.source = "import";
    project.config = { permissions: [], workspaceRoots: [] };
    for (const file of project.files) { file.id = id("code-file"); file.draft = file.content; }
    project.openFileIds = project.files[0] ? [project.files[0].id] : [];
    project.activeFileId = project.openFileIds[0] || "";
    return project;
  }
  const CRC_TABLE = (() => { const table = new Uint32Array(256); for (let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;} return table; })();
  function crc32(bytes) { let crc = 0xffffffff; for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
  function createStoredZip(files) {
    const encoder = new TextEncoder(); const chunks = []; const central = []; let offset = 0;
    const u16 = (n) => new Uint8Array([n & 255, (n >>> 8) & 255]);
    const u32 = (n) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
    const seenZipPaths = new Set();
    for (const file of arr(files, LIMITS.codeFilesPerProject)) {
      const path = normalizeCodePath(file.path);
      if (!path || isSecretCodePath(path) || seenZipPaths.has(path.toLowerCase())) continue;
      seenZipPaths.add(path.toLowerCase());
      const name = encoder.encode(path); const data = encoder.encode(str(file.content, LIMITS.codeFileChars)); const crc = crc32(data);
      const local = [u32(0x04034b50),u16(20),u16(0x0800),u16(0),u16(0),u16(0),u32(crc),u32(data.length),u32(data.length),u16(name.length),u16(0),name,data];
      const localSize = local.reduce((sum, part) => sum + part.length, 0);
      chunks.push(...local);
      central.push(u32(0x02014b50),u16(20),u16(20),u16(0x0800),u16(0),u16(0),u16(0),u32(crc),u32(data.length),u32(data.length),u16(name.length),u16(0),u16(0),u16(0),u16(0),u32(0),u32(offset),name);
      offset += localSize;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const count = seenZipPaths.size;
    chunks.push(...central,u32(0x06054b50),u16(0),u16(0),u16(count),u16(count),u32(centralSize),u32(offset),u16(0));
    const total = chunks.reduce((sum, part) => sum + part.length, 0); const out = new Uint8Array(total); let pos = 0;
    for (const chunk of chunks) { out.set(chunk, pos); pos += chunk.length; }
    return out;
  }
  async function parseZipProject(buffer, name = "Imported ZIP") {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length > LIMITS.importBytes) throw new Error("ZIP import is too large.");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("ZIP central directory was not found.");
    const count = view.getUint16(eocd + 10, true); const centralOffset = view.getUint32(eocd + 16, true);
    const centralSize = view.getUint32(eocd + 12, true);
    if (count > LIMITS.codeFilesPerProject * 2) throw new Error("ZIP contains too many entries.");
    if (centralOffset > eocd || centralOffset + centralSize > bytes.length) throw new Error("ZIP central directory is invalid.");
    const decoder = new TextDecoder(); const files = []; const seenZipPaths = new Set(); let pos = centralOffset; let total = 0;
    for (let index = 0; index < count; index++) {
      if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) throw new Error("ZIP central directory is invalid.");
      const method = view.getUint16(pos + 10, true); const expectedCrc = view.getUint32(pos + 16, true);
      const compressedSize = view.getUint32(pos + 20, true);
      const size = view.getUint32(pos + 24, true); const nameLength = view.getUint16(pos + 28, true);
      const extraLength = view.getUint16(pos + 30, true); const commentLength = view.getUint16(pos + 32, true);
      const localOffset = view.getUint32(pos + 42, true);
      if (pos + 46 + nameLength + extraLength + commentLength > bytes.length) throw new Error("ZIP central directory is invalid.");
      const rawPath = decoder.decode(bytes.slice(pos + 46, pos + 46 + nameLength));
      const path = normalizeCodePath(rawPath);
      pos += 46 + nameLength + extraLength + commentLength;
      if (!path || rawPath.endsWith("/") || seenZipPaths.has(path.toLowerCase()) || !isCodeTextPath(path) || isSecretCodePath(path) || size > LIMITS.codeFileChars) continue;
      seenZipPaths.add(path.toLowerCase());
      if (total + size > LIMITS.codeProjectChars || files.length >= LIMITS.codeFilesPerProject) break;
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("ZIP local header is invalid.");
      const localNameLength = view.getUint16(localOffset + 26, true); const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (dataStart > bytes.length || compressedSize > bytes.length - dataStart) throw new Error("ZIP entry data is out of bounds.");
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      let data;
      if (method === 0) data = compressed;
      else if (method === 8 && typeof DecompressionStream !== "undefined") {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const reader = stream.getReader(); const chunks = []; let inflated = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          inflated += value.length;
          if (inflated > LIMITS.codeFileChars) { await reader.cancel(); data = null; break; }
          chunks.push(value);
        }
        if (data !== null) {
          data = new Uint8Array(inflated); let offset = 0;
          for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
        }
      } else continue;
      if (!data || data.length !== size || data.includes(0) || crc32(data) !== expectedCrc) continue;
      total += size; files.push({ path, content: decoder.decode(data), draft: decoder.decode(data) });
    }
    const project = normalizeCodeProject({ name: str(name, 120, "Imported ZIP"), source: "import", files });
    if (!project || !project.files.length) throw new Error("ZIP contains no supported text files within the safety limits.");
    return project;
  }

  /* Pro / Support architecture.
     Free is the complete current product: every feature that exists today is
     free and stays free. Pro entries below are planned entitlements only;
     nothing is sold, charged, or unlocked in this build. Sponsor, crypto
     checkout, wallet, and license-verification endpoints are empty
     placeholders that only the owner (A.R.J) may fill with real values.
     A license key check here validates format and a typo checksum only.
     That is never proof of purchase: Pro unlocks only when a future
     verification service returns a verified license (status "verified"). */
  const SUPPORT_CONFIG = Object.freeze({
    owner: "A.R.J",
    githubUrl: "https://github.com/ARJ-CODEX",
    sponsorUrl: "",
    cryptoCheckoutUrl: "",
    cryptoWallets: Object.freeze([]),
    licenseVerificationUrl: "",
    supportUrl: ""
  });
  const FEATURE_CATALOG = Object.freeze([
    { id: "agents-chat", tier: "free", availability: "available", label: "Agents and streaming chat", description: "Specialist agents, providers, memory, and knowledge search." },
    { id: "prompts", tier: "free", availability: "available", label: "Prompt library", description: "Templates, variables, favorites, history, import, and export." },
    { id: "code-studio", tier: "free", availability: "available", label: "Code Studio", description: "Local projects, AI diff review, checkpoints, and safe import/export." },
    { id: "create-studio", tier: "free", availability: "available", label: "Create studio", description: "Image, video, audio, and written content through your providers." },
    { id: "tools-mcp", tier: "free", availability: "available", label: "Built-in tools and MCP", description: "Approved tool calls and remote MCP servers over Streamable HTTP." },
    { id: "backup", tier: "free", availability: "available", label: "Backup, import, and export", description: "Local data controls with secrets excluded from exports." },
    { id: "pro-advanced-workflows", tier: "pro", availability: "planned", label: "Advanced workflow packs", description: "Planned Pro entitlement. Not available or sold yet." },
    { id: "pro-team-profiles", tier: "pro", availability: "planned", label: "Team profiles and shared presets", description: "Planned Pro entitlement. Not available or sold yet." },
    { id: "pro-priority-support", tier: "pro", availability: "planned", label: "Priority support", description: "Planned Pro entitlement. Not available or sold yet." },
    { id: "pro-early-access", tier: "pro", availability: "planned", label: "Early access to new FORGE tools", description: "Planned Pro entitlement. Not available or sold yet." }
  ].map((feature) => Object.freeze(feature)));
  const PRO_FEATURE_IDS = FEATURE_CATALOG.filter((f) => f.tier === "pro").map((f) => f.id);
  const LICENSE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const LICENSE_PATTERN = new RegExp(`^AF-PRO-([${LICENSE_ALPHABET}]{4})-([${LICENSE_ALPHABET}]{4})-([${LICENSE_ALPHABET}]{4})-([${LICENSE_ALPHABET}]{4})$`);
  const LICENSE_MASKED_PATTERN = new RegExp(`^AF-PRO-••••-••••-••••-[${LICENSE_ALPHABET}]{4}$`);
  function defaultSupport() {
    return { license: { status: "none", plan: "", maskedKey: "", features: [], checkedAt: 0, expiresAt: 0 } };
  }
  function licenseCheckDigit(payload) {
    const text = str(payload, 15).toUpperCase();
    if (text.length !== 15 || [...text].some((ch) => !LICENSE_ALPHABET.includes(ch))) return "";
    let sum = 0;
    for (let i = 0; i < text.length; i++) sum += (LICENSE_ALPHABET.indexOf(text[i]) + 1) * (i + 1);
    return LICENSE_ALPHABET[sum % LICENSE_ALPHABET.length];
  }
  function validateLicenseKey(value) {
    const normalized = str(value, 200).replace(/\s+/g, "").toUpperCase();
    if (!normalized) return { ok: false, code: "empty", message: "Enter a license key first." };
    const match = LICENSE_PATTERN.exec(normalized);
    if (!match) return { ok: false, code: "format", message: "That key does not match the format AF-PRO-XXXX-XXXX-XXXX-XXXX. Check for missing groups or the letters I, L, O and digits 0, 1, which are never used." };
    const body = match.slice(1).join("");
    if (licenseCheckDigit(body.slice(0, 15)) !== body[15]) {
      return { ok: false, code: "checksum", message: "That key failed its checksum, so it likely contains a typing error. Check each group and try again." };
    }
    return {
      ok: true, code: "format-valid", status: "pending-verification",
      maskedKey: `AF-PRO-••••-••••-••••-${body.slice(12)}`,
      message: "Key format and checksum are valid. License verification is not configured in this build yet, so the key is saved as pending verification and Pro is not unlocked. Free features are unaffected."
    };
  }
  function licenseStateFromKey(value, now = Date.now()) {
    const result = validateLicenseKey(value);
    if (!result.ok) return { result, license: null };
    return { result, license: { status: "pending-verification", plan: "pro", maskedKey: result.maskedKey, features: [], checkedAt: num(now, Date.now(), 0, 4102444800000), expiresAt: 0 } };
  }
  function normalizeSupport(raw, now = Date.now()) {
    const license = raw && typeof raw === "object" && raw.license && typeof raw.license === "object" ? raw.license : {};
    let status = ["none", "pending-verification", "verified", "expired"].includes(license.status) ? license.status : "none";
    const maskedKey = LICENSE_MASKED_PATTERN.test(str(license.maskedKey, 40)) ? license.maskedKey : "";
    if (status !== "none" && !maskedKey) status = "none";
    if (status === "none") return defaultSupport();
    const expiresAt = Math.round(num(license.expiresAt, 0, 0, 4102444800000));
    if (status === "verified" && expiresAt && expiresAt <= now) status = "expired";
    let features = [...new Set(arr(license.features, PRO_FEATURE_IDS.length).filter((id) => PRO_FEATURE_IDS.includes(id)))];
    if (status === "verified" && !features.length) features = [...PRO_FEATURE_IDS];
    if (status !== "verified") features = [];
    return { license: {
      status, plan: "pro", maskedKey, features,
      checkedAt: Math.round(num(license.checkedAt, 0, 0, 4102444800000)), expiresAt
    } };
  }
  function supportOf(stateOrSupport, now = Date.now()) {
    if (!stateOrSupport || typeof stateOrSupport !== "object") return defaultSupport();
    return normalizeSupport(stateOrSupport.license ? stateOrSupport : stateOrSupport.support, now);
  }
  function isProActive(stateOrSupport, now = Date.now()) {
    const { license } = supportOf(stateOrSupport, now);
    return license.status === "verified" && (!license.expiresAt || license.expiresAt > now);
  }
  function planStatus(stateOrSupport, now = Date.now()) {
    const { license } = supportOf(stateOrSupport, now);
    if (isProActive(stateOrSupport, now)) return "pro";
    if (license.status === "pending-verification") return "pending-verification";
    if (license.status === "expired" || license.status === "verified") return "expired";
    return "free";
  }
  function hasEntitlement(stateOrSupport, featureId, now = Date.now()) {
    const feature = FEATURE_CATALOG.find((item) => item.id === featureId);
    if (!feature) return false;
    if (feature.tier === "free") return true;
    return isProActive(stateOrSupport, now) && supportOf(stateOrSupport, now).license.features.includes(featureId);
  }
  function entitlementsFor(stateOrSupport, now = Date.now()) {
    const result = {};
    for (const feature of FEATURE_CATALOG) result[feature.id] = hasEntitlement(stateOrSupport, feature.id, now);
    return result;
  }


  const COMPANION_SCOPES = Object.freeze([
    { id: "status", label: "View desktop status" },
    { id: "agents", label: "View agents" },
    { id: "tasks", label: "View and create tasks" },
    { id: "approvals", label: "Approve or decline requests" },
    { id: "files", label: "Send files and photos to desktop" }
  ]);
  function normalizeCompanion(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const scopes = arr(source.scopes, 10).map((item) => str(item, 40)).filter((item) => COMPANION_SCOPES.some((scope) => scope.id === item));
    const status = ["not-paired", "pairing-code-ready", "waiting-approval", "paired", "paused", "revoked", "unreachable"].includes(source.status) ? source.status : "not-paired";
    return {
      deviceRole: ["auto", "desktop", "companion"].includes(source.deviceRole) ? source.deviceRole : "auto",
      desktopName: str(source.desktopName, 80, "AgentForge Desktop") || "AgentForge Desktop",
      deviceName: str(source.deviceName, 80, "Phone companion") || "Phone companion",
      bridgeUrl: validHttpUrl(source.bridgeUrl) ? str(source.bridgeUrl, 500).replace(/\/$/, "") : "",
      bridgeHostMode: source.bridgeHostMode === "lan" ? "lan" : "localhost",
      status, scopes: scopes.length ? [...new Set(scopes)] : ["status", "agents", "tasks", "approvals", "files"],
      pairingRequestId: str(source.pairingRequestId, 100),
      pairedAt: num(source.pairedAt, 0, 0, 4102444800000),
      lastSeenAt: num(source.lastSeenAt, 0, 0, 4102444800000),
      pairingExpiresAt: num(source.pairingExpiresAt, 0, 0, 4102444800000),
      token: str(source.token, 500),
      requests: arr(source.requests, 50).map((item) => item && typeof item === "object" ? {
        id: str(item.id, 100), deviceName: str(item.deviceName, 80, "Phone companion"),
        scopes: arr(item.scopes, 10).map((scope) => str(scope, 40)).filter((scope) => COMPANION_SCOPES.some((entry) => entry.id === scope)),
        status: ["pending", "approved", "declined", "revoked", "paused"].includes(item.status) ? item.status : "pending",
        createdAt: num(item.createdAt, Date.now(), 0, 4102444800000),
        expiresAt: num(item.expiresAt, 0, 0, 4102444800000),
        lastSeenAt: num(item.lastSeenAt, 0, 0, 4102444800000)
      } : null).filter((item) => item && item.id),
      approvals: arr(source.approvals, 100).map((item) => item && typeof item === "object" ? {
        id: str(item.id, 100), title: str(item.title, 200, "Approval request"), detail: str(item.detail, 2000),
        scope: str(item.scope, 40, "approvals"), status: ["pending", "approved", "declined"].includes(item.status) ? item.status : "pending",
        source: str(item.source, 80, "Desktop"), createdAt: num(item.createdAt, Date.now(), 0, 4102444800000)
      } : null).filter((item) => item && item.id),
      remoteStatus: source.remoteStatus && typeof source.remoteStatus === "object" ? {
        desktopName: str(source.remoteStatus.desktopName, 80), version: str(source.remoteStatus.version, 40),
        agents: arr(source.remoteStatus.agents, 100).map((item) => ({ id: str(item && item.id, 100), name: str(item && item.name, 120), role: str(item && item.role, 200) })).filter((item) => item.name),
        tasks: arr(source.remoteStatus.tasks, 100).map((item) => ({ id: str(item && item.id, 100), title: str(item && item.title, 240), status: str(item && item.status, 40) })).filter((item) => item.title),
        approvals: arr(source.remoteStatus.approvals, 100).map((item) => ({ id: str(item && item.id, 100), title: str(item && item.title, 200), detail: str(item && item.detail, 1000), status: str(item && item.status, 40, "pending") })).filter((item) => item.id),
        updatedAt: num(source.remoteStatus.updatedAt, 0, 0, 4102444800000)
      } : null
    };
  }
  function companionStatusLabel(status) {
    return {
      "not-paired": "Not paired", "pairing-code-ready": "Pairing code ready", "waiting-approval": "Waiting for desktop approval",
      paired: "Paired", paused: "Paused", revoked: "Revoked", unreachable: "Desktop bridge unreachable"
    }[status] || "Not paired";
  }
  function normalizeQuotaSnapshot(raw) {
    if (!raw || typeof raw !== "object") return null;
    const clean = {
      providerId: str(raw.providerId, 100), providerName: str(raw.providerName, 120), model: str(raw.model, 200),
      source: ["provider-headers", "provider-api", "user-limit", "local-ledger", "unknown"].includes(raw.source) ? raw.source : "unknown",
      requestLimit: Math.round(num(raw.requestLimit, 0, 0, 1e12)), requestRemaining: Math.round(num(raw.requestRemaining, 0, 0, 1e12)),
      tokenLimit: Math.round(num(raw.tokenLimit, 0, 0, 1e12)), tokenRemaining: Math.round(num(raw.tokenRemaining, 0, 0, 1e12)),
      resetAt: num(raw.resetAt, 0, 0, 4102444800000), retryAfterSeconds: Math.round(num(raw.retryAfterSeconds, 0, 0, 1e9)),
      updatedAt: num(raw.updatedAt, Date.now(), 0, 4102444800000)
    };
    return clean.providerId || clean.providerName ? clean : null;
  }
  function quotaFromHeaders(provider, headers, now = Date.now()) {
    const get = (name) => {
      if (!headers) return "";
      if (typeof headers.get === "function") return headers.get(name) || "";
      return headers[name] || headers[name.toLowerCase()] || "";
    };
    const number = (...names) => {
      for (const name of names) {
        const value = Number(String(get(name)).replace(/[^0-9.]/g, ""));
        if (Number.isFinite(value) && value > 0) return Math.round(value);
      }
      return 0;
    };
    const resetRaw = ["x-ratelimit-reset-requests", "x-ratelimit-reset-tokens", "anthropic-ratelimit-requests-reset", "anthropic-ratelimit-tokens-reset", "x-ratelimit-reset"]
      .map((name) => get(name)).find(Boolean) || "";
    let resetAt = 0;
    if (resetRaw) {
      const parsed = Date.parse(resetRaw);
      if (Number.isFinite(parsed)) resetAt = parsed;
      else {
        const seconds = Number(String(resetRaw).replace(/[^0-9.]/g, ""));
        if (seconds > 0) resetAt = seconds > 1e12 ? seconds : seconds > 1e9 ? seconds * 1000 : now + seconds * 1000;
      }
    }
    const snapshot = normalizeQuotaSnapshot({
      providerId: provider && provider.id, providerName: provider && provider.name, model: provider && provider.model,
      source: "provider-headers",
      requestLimit: number("x-ratelimit-limit-requests", "anthropic-ratelimit-requests-limit", "x-ratelimit-limit"),
      requestRemaining: number("x-ratelimit-remaining-requests", "anthropic-ratelimit-requests-remaining", "x-ratelimit-remaining"),
      tokenLimit: number("x-ratelimit-limit-tokens", "anthropic-ratelimit-tokens-limit"),
      tokenRemaining: number("x-ratelimit-remaining-tokens", "anthropic-ratelimit-tokens-remaining"),
      resetAt, retryAfterSeconds: number("retry-after"), updatedAt: now
    });
    return snapshot && (snapshot.requestLimit || snapshot.requestRemaining || snapshot.tokenLimit || snapshot.tokenRemaining || snapshot.resetAt || snapshot.retryAfterSeconds) ? snapshot : null;
  }
  function usageBarModel(used, limit, source = "local-ledger") {
    const cleanUsed = Math.max(0, Number(used) || 0);
    const cleanLimit = Math.max(0, Number(limit) || 0);
    const percent = cleanLimit ? Math.min(100, cleanUsed / cleanLimit * 100) : 0;
    return {
      used: Math.round(cleanUsed), limit: Math.round(cleanLimit), remaining: cleanLimit ? Math.max(0, Math.round(cleanLimit - cleanUsed)) : null,
      percent, level: !cleanLimit ? "unknown" : percent >= 95 ? "critical" : percent >= 85 ? "warning" : percent >= 70 ? "notice" : "ok",
      source: cleanLimit ? source : "unknown"
    };
  }
  function contextUsageModel(messages, tools, provider, intensity = "balanced", reasoningLevelValue = "auto") {
    /* Null/invalid providers previously crashed here (normalizeProvider
       returns null); fall back to a validated default provider. */
    const cleanProvider = normalizeProvider(provider) ||
      normalizeProvider({ type: "demo", presetId: "demo", model: "demo" });
    const plan = reasoningPlan(cleanProvider, intensity, reasoningLevelValue);
    const limit = tokenLimitValue(cleanProvider.contextTokens, "input", TOKEN_LIMITS.input.defaultValue);
    const requestedReserve = Math.min(
      tokenLimitValue(cleanProvider.maxOutputTokens, "output", TOKEN_LIMITS.output.defaultValue),
      plan.maxTokensCap);
    /* A reserve larger than the whole input limit is a configuration
       error, not a 100% bar: clamp the displayed reserve to the limit
       and flag it so the UI can say so. */
    const reserveExceedsLimit = requestedReserve > limit;
    const outputReserve = Math.min(requestedReserve, limit);
    const budgeted = applyInputTokenBudget(messages, tools, limit);
    const used = budgeted.estimatedInputTokens;
    const remaining = Math.max(0, limit - used - outputReserve);
    const percent = Math.min(100, (used + outputReserve) / Math.max(1, limit) * 100);
    const budget = compactionBudget(cleanProvider);
    return {
      used, inputLimit: limit, outputReserve, requestedOutputReserve: requestedReserve,
      reserveExceedsLimit, remaining, percent,
      percentRaw: (used + outputReserve) / Math.max(1, limit) * 100,
      effectiveBudget: budget.effectiveBudget,
      autoThresholdTokens: budget.autoThresholdTokens,
      targetTokens: budget.targetTokens,
      usedPercent: Math.min(100, used / Math.max(1, limit) * 100),
      reservePercent: Math.min(100, outputReserve / Math.max(1, limit) * 100),
      /* Same levels as the footer/compaction policy: soft 70% / auto 80% /
         hard 95% of the effective budget, judged on used input tokens. */
      level: used >= budget.hardThresholdTokens ? "critical"
        : used >= budget.autoThresholdTokens ? "warning"
        : used >= budget.softWarnTokens ? "notice" : "ok",
      truncated: budgeted.truncated,
      warning: [budgeted.warning,
        reserveExceedsLimit ? `Output reserve (${requestedReserve.toLocaleString("en-US")} tokens) exceeds the input context limit (${limit.toLocaleString("en-US")} tokens); lower maximum output or raise the input limit.` : ""
      ].filter(Boolean).join(" "),
      source: "local-estimate"
    };
  }
  /* Footer context fill + auto-compact (MiniMax 1.2.7 review fix).
     One estimator (estimateMessageTokens) and one budget model feed the
     footer, the run estimate, the compaction banner, and the planner, so
     every number on screen agrees.
     Effective budget = input limit - output reserve (capped at 25% of the
     limit) - tool-round reserve (5%, capped 4,096) - safety reserve (5%).
     Soft warning at 70% of the effective budget, auto-compact at 80%,
     hard ceiling at 95%. Compaction targets 40% of the raw limit (inside
     the 40-50% band), which leaves a wide hysteresis gap below the auto
     threshold so the next message cannot immediately re-trigger it.
     Auto-compaction is skipped when the projected saving is under 25%
     (unless the hard ceiling is crossed), preventing thrash. */
  const COMPACTION_POLICY = Object.freeze({
    softWarnPercent: 70, autoPercent: 80, hardPercent: 95,
    targetPercent: 40, minSavingsShare: 0.25
  });
  /* Legacy export: percent of the *effective* budget that auto-compacts. */
  const AUTO_COMPACT_PERCENT = COMPACTION_POLICY.autoPercent;
  function compactionBudget(provider) {
    const cleanProvider = normalizeProvider(provider) ||
      normalizeProvider({ type: "demo", presetId: "demo", model: "demo" });
    const limit = tokenLimitValue(cleanProvider.contextTokens, "input", TOKEN_LIMITS.input.defaultValue);
    const outputReserve = Math.min(
      tokenLimitValue(cleanProvider.maxOutputTokens, "output", TOKEN_LIMITS.output.defaultValue),
      Math.floor(limit * 0.25));
    const toolReserve = Math.min(4096, Math.ceil(limit * 0.05));
    const safetyReserve = Math.ceil(limit * 0.05);
    const effectiveBudget = Math.max(Math.floor(limit * 0.5),
      limit - outputReserve - toolReserve - safetyReserve);
    const autoThresholdTokens = Math.floor(effectiveBudget * COMPACTION_POLICY.autoPercent / 100);
    const targetTokens = Math.min(Math.round(limit * COMPACTION_POLICY.targetPercent / 100),
      Math.floor(autoThresholdTokens * 0.85));
    return {
      limit, outputReserve, toolReserve, safetyReserve, effectiveBudget,
      softWarnTokens: Math.floor(effectiveBudget * COMPACTION_POLICY.softWarnPercent / 100),
      autoThresholdTokens,
      hardThresholdTokens: Math.floor(effectiveBudget * COMPACTION_POLICY.hardPercent / 100),
      targetTokens,
      thresholdPercent: COMPACTION_POLICY.autoPercent,
      targetPercent: COMPACTION_POLICY.targetPercent
    };
  }
  function contextFillModel(messages, provider, extraTokens = 0) {
    const budget = compactionBudget(provider);
    const used = (Array.isArray(messages) ? messages : [])
      .reduce((sum, message) => sum + estimateMessageTokens(message), 0) +
      Math.max(0, Math.round(Number(extraTokens) || 0));
    /* percent is the honest, uncapped share of the raw input limit (it can
       exceed 100); percentCapped only drives the bar width. */
    const percent = used / Math.max(1, budget.limit) * 100;
    const effectivePercent = used / Math.max(1, budget.effectiveBudget) * 100;
    return {
      used, limit: budget.limit, percent, percentCapped: Math.min(100, percent),
      effectivePercent, effectiveBudget: budget.effectiveBudget,
      outputReserve: budget.outputReserve, toolReserve: budget.toolReserve,
      safetyReserve: budget.safetyReserve,
      softWarnTokens: budget.softWarnTokens,
      autoThresholdTokens: budget.autoThresholdTokens,
      hardThresholdTokens: budget.hardThresholdTokens,
      targetTokens: budget.targetTokens,
      remaining: Math.max(0, budget.limit - used),
      level: used >= budget.hardThresholdTokens ? "critical"
        : used >= budget.autoThresholdTokens ? "warning"
        : used >= budget.softWarnTokens ? "notice" : "ok",
      autoCompact: used >= budget.autoThresholdTokens,
      hard: used >= budget.hardThresholdTokens,
      thresholdPercent: COMPACTION_POLICY.autoPercent,
      targetPercent: COMPACTION_POLICY.targetPercent
    };
  }
  function autoCompactDecision(messages, provider, extraTokens = 0) {
    const fill = contextFillModel(messages, provider, extraTokens);
    const list = Array.isArray(messages) ? messages : [];
    const plan = planCompaction(list, {
      contextLimit: fill.limit, effectiveBudget: fill.effectiveBudget,
      thresholdTokens: fill.autoThresholdTokens,
      hardThresholdTokens: fill.hardThresholdTokens,
      targetTokens: fill.targetTokens,
      keepTokens: Math.min(15000, Math.floor(fill.targetTokens * 0.5))
    });
    const savingsOk = plan.savingsShare >= COMPACTION_POLICY.minSavingsShare;
    const needed = fill.autoCompact && list.length >= 4 && plan.summariseCount > 0 &&
      (savingsOk || fill.hard);
    return {
      ...fill, plan,
      projectedTokens: plan.projectedTokens,
      projectedPercent: plan.projectedTokens / Math.max(1, fill.limit) * 100,
      savingsShare: plan.savingsShare,
      needed,
      reason: needed
        ? `Context is ${Math.round(fill.percent)}% full (${fill.used.toLocaleString("en-US")} / ${fill.limit.toLocaleString("en-US")} estimated tokens; auto-compact threshold ${fill.autoThresholdTokens.toLocaleString("en-US")} = ${COMPACTION_POLICY.autoPercent}% of the ${fill.effectiveBudget.toLocaleString("en-US")}-token effective budget); auto-compacting older messages into a summary targeting about ${fill.targetTokens.toLocaleString("en-US")} tokens (${COMPACTION_POLICY.targetPercent}%).`
        : fill.autoCompact && list.length >= 4 && !savingsOk
          ? `Auto-compaction skipped: projected saving is only ${Math.round(plan.savingsShare * 100)}% (minimum ${Math.round(COMPACTION_POLICY.minSavingsShare * 100)}%), so compacting now would thrash without freeing real space.`
          : ""
    };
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
      conversations: [], conversationFolders: [], memories: [], documents: [], tasks: [], workflows: [], schedules: [], mcpServers: [], mediaJobs: [], mediaAssets: [], prompts: [], promptHistory: [], codeProjects: [codeProjectTemplate("web")], codeSnippets: [],
      activity: [], tombstones: { conversations: [], memories: [] }, companion: normalizeCompanion({}), quotaSnapshots: [], skills: emptySkillsState(), support: defaultSupport(), settings: { activeAgentId: agents[0].id, activeConversationId: "", selectedConversationFolderId: "all", theme: "main", motion: "system", composerColor: "black", requireToolApproval: true, workIntensity: "balanced", reasoningLevel: "auto", permissionMode: "ask", permissionRules: [], workspaceRoots: [], childAgentMaxDepth: 1, activeCodeProjectId: "", codeWrap: false, codeFontSize: 14, codeTabSize: 2 },
      usage: { requests: 0, estimatedTokens: 0, toolCalls: 0 }, usageEvents: []
    };
  }

  function normalizeTombstones(raw) {
    const clean = (list) => {
      const byId = new Map();
      for (const item of arr(list, 2000)) {
        if (!item || typeof item !== "object") continue;
        const id = str(item.id, 100);
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) continue;
        const at = num(item.at, 0, 0, 4102444800000);
        if (!byId.has(id) || byId.get(id) < at) byId.set(id, at);
      }
      return [...byId.entries()].map(([id, at]) => ({ id, at })).sort((a, b) => b.at - a.at).slice(0, 1000);
    };
    const source = raw && typeof raw === "object" ? raw : {};
    return { conversations: clean(source.conversations), memories: clean(source.memories) };
  }
  function memoryKey(text) {
    return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
  }
  /* Union merge for multi-tab / mirror recovery: neither copy may
     clobber the other. Per item the newer updatedAt wins; a tombstone
     newer than the item keeps a deletion deleted. Everything outside
     conversations/memories/folders/tombstones stays from local. */
  function mergeWorkspaceStates(local, remote) {
    const base = local && typeof local === "object" ? local : {};
    const other = remote && typeof remote === "object" ? remote : {};
    const tombstones = normalizeTombstones({
      conversations: [...(base.tombstones?.conversations || []), ...(other.tombstones?.conversations || [])],
      memories: [...(base.tombstones?.memories || []), ...(other.tombstones?.memories || [])]
    });
    const dead = {
      conversations: new Map(tombstones.conversations.map((t) => [t.id, t.at])),
      memories: new Map(tombstones.memories.map((t) => [t.id, t.at]))
    };
    const union = (a, b, stamp, deadMap) => {
      const byId = new Map();
      for (const item of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
        if (!item || !item.id) continue;
        const prev = byId.get(item.id);
        if (!prev || stamp(item) >= stamp(prev)) byId.set(item.id, item);
      }
      return [...byId.values()].filter((item) => !(deadMap.get(item.id) > stamp(item)));
    };
    const conversations = union(base.conversations, other.conversations,
      (c) => Number(c.updatedAt || c.createdAt || 0), dead.conversations)
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)).slice(0, LIMITS.conversations);
    const memories = union(base.memories, other.memories,
      (m) => Number(m.updatedAt || m.createdAt || 0), dead.memories)
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0, LIMITS.memories);
    const conversationFolders = union(base.conversationFolders, other.conversationFolders,
      (f) => Number(f.updatedAt || f.createdAt || 0), new Map()).slice(0, LIMITS.conversationFolders);
    return { ...base, conversations, memories, conversationFolders, tombstones };
  }
  /* A reply that was streaming when the app died is kept, marked
     interrupted, never silently dropped or shown as complete. */
  function recoverInterruptedMessages(state) {
    let recovered = 0;
    for (const conversation of (state && state.conversations) || []) {
      for (const message of conversation.messages || []) {
        if (message.status === "streaming") {
          message.status = "interrupted";
          message.content = `${String(message.content || "").trim()}\n\n[Interrupted — partial response kept.]`.trim();
          recovered++;
        }
      }
    }
    return recovered;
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
    const folderSeen = new Set();
    const conversationFolders = [];
    const folderNames = new Set();
    for (const rawFolder of arr(raw.conversationFolders, LIMITS.conversationFolders)) {
      const folder = normalizeConversationFolder(rawFolder, folderSeen);
      if (!folder) continue;
      const key = folder.name.toLowerCase();
      if (folderNames.has(key)) {
        let suffix = 2;
        while (folderNames.has(`${key} ${suffix}`)) suffix++;
        folder.name = `${folder.name} ${suffix}`.slice(0, 80);
      }
      folderNames.add(folder.name.toLowerCase());
      conversationFolders.push(folder);
    }
    const folderSet = new Set(conversationFolders.map((folder) => folder.id));
    const conversationSeen = new Set();
    const conversations = arr(raw.conversations, LIMITS.conversations).map((c) => normalizeConversation(c, conversationSeen, agentSet, folderSet)).filter(Boolean);
    for (const c of conversations) if (!agentSet.has(c.agentId)) c.agentId = agents[0].id;
    const settings = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
    return {
      version: 1, providers, agents, conversations, conversationFolders,
      memories: (() => { const s = new Set(); return arr(raw.memories, LIMITS.memories).map((m) => normalizeMemory(m, s)).filter(Boolean); })(),
      documents: (() => { const s = new Set(); return arr(raw.documents, LIMITS.documents).map((d) => normalizeDocument(d, s)).filter(Boolean); })(),
      tasks: (() => { const s = new Set(); return arr(raw.tasks, LIMITS.tasks).map((t) => normalizeTask(t, s)).filter(Boolean); })(),
      workflows: (() => { const s = new Set(); return arr(raw.workflows, LIMITS.workflows).map((w) => normalizeWorkflow(w, s, agentSet)).filter(Boolean); })(),
      schedules: (() => { const s = new Set(); return arr(raw.schedules, LIMITS.schedules).map((item) => normalizeSchedule(item, s, agentSet)).filter(Boolean); })(),
      mcpServers: (() => { const s = new Set(); return arr(raw.mcpServers, LIMITS.mcpServers).map((server) => normalizeMcpServer(server, s)).filter(Boolean); })(),
      mediaJobs: (() => { const s = new Set(); return arr(raw.mediaJobs, 5000).map((j) => normalizeMediaJob(j, s)).filter(Boolean).slice(0, LIMITS.mediaJobs); })(),
      mediaAssets: (() => { const s = new Set(); return arr(raw.mediaAssets, 5000).map((a) => normalizeMediaAsset(a, s)).filter(Boolean).slice(0, LIMITS.mediaAssets); })(),
      prompts: (() => { const s = new Set(); return dedupePromptSlugs(arr(raw.prompts, 5000).map((prompt) => normalizePrompt(prompt, s)).filter(Boolean).slice(0, LIMITS.prompts)); })(),
      promptHistory: (() => { const s = new Set(); return arr(raw.promptHistory, LIMITS.promptHistory).map((item) => item && typeof item === "object" ? { id: cleanId(item.id, "prompt-use", s), promptId: str(item.promptId, 100), title: str(item.title, 200), target: str(item.target, 40), createdAt: num(item.createdAt, Date.now(), 0, 4102444800000) } : null).filter(Boolean); })(),
      codeProjects: (() => { const seenProjects = new Set(); const projects = arr(raw.codeProjects, 100).map((p) => normalizeCodeProject(p, seenProjects)).filter(Boolean).slice(0, LIMITS.codeProjects); return projects.length ? projects : fallback.codeProjects; })(),
      codeSnippets: (() => { const s = new Set(); return arr(raw.codeSnippets, 2000).map((snippet) => normalizeCodeSnippet(snippet, s)).filter(Boolean).slice(0, LIMITS.codeSnippets); })(),
      activity: (() => { const s = new Set(); return arr(raw.activity, LIMITS.activity).map((a) => a && typeof a === "object" ? {
        id: cleanId(a.id, "activity", s), type: str(a.type, 60, "info"),
        message: str(a.message, 1000), createdAt: num(a.createdAt, Date.now(), 0, 4102444800000)
      } : null).filter(Boolean); })(),
      tombstones: normalizeTombstones(raw.tombstones),
      companion: normalizeCompanion(raw.companion),
      quotaSnapshots: arr(raw.quotaSnapshots, 100).map(normalizeQuotaSnapshot).filter(Boolean),
      skills: normalizeSkillsState(raw.skills),
      support: normalizeSupport(raw.support),
      settings: {
        activeAgentId: agentSet.has(settings.activeAgentId) ? settings.activeAgentId : agents[0].id,
        activeConversationId: conversations.some((c) => c.id === settings.activeConversationId) ? settings.activeConversationId : "",
        selectedConversationFolderId: ["all", "unfiled", "archived"].includes(settings.selectedConversationFolderId) || folderSet.has(settings.selectedConversationFolderId) ? settings.selectedConversationFolderId : "all",
        theme: settings.theme === "dark" ? "main" : ["main", "auto", "light", "night"].includes(settings.theme) ? settings.theme : "main",
        motion: ["full", "reduced"].includes(settings.motion) ? settings.motion : "system",
        composerColor: ["red", "gray", "black", "white"].includes(settings.composerColor) ? settings.composerColor : "black",
        requireToolApproval: true,
        workIntensity: normalizeIntensity(settings.workIntensity),
        reasoningLevel: normalizeReasoningLevel(settings.reasoningLevel),
        permissionMode: ["plan", "ask", "auto", "full"].includes(settings.permissionMode) ? settings.permissionMode : "ask", monthlyTokenBudget: Math.round(num(settings.monthlyTokenBudget, 0, 0, 1e12)),
        permissionRules: normalizePermissionRules(settings.permissionRules),
        workspaceRoots: normalizeWorkspaceRoots(settings.workspaceRoots),
        childAgentMaxDepth: Math.max(1, Math.min(4, Math.floor(Number(settings.childAgentMaxDepth)) || 1)),
        activeCodeProjectId: str(settings.activeCodeProjectId, 100),
        codeWrap: bool(settings.codeWrap, false),
        codeFontSize: Math.round(num(settings.codeFontSize, 14, 14, 22)),
        codeTabSize: [2,4].includes(settings.codeTabSize) ? settings.codeTabSize : 2
      },
      usage: {
        requests: Math.round(num(raw.usage && raw.usage.requests, 0, 0, 1e9)),
        estimatedTokens: Math.round(num(raw.usage && raw.usage.estimatedTokens, 0, 0, 1e12)),
        toolCalls: Math.round(num(raw.usage && raw.usage.toolCalls, 0, 0, 1e9))
      },
      usageEvents: arr(raw.usageEvents, 2000).map((event) => event && typeof event === "object" ? {
        at: Math.round(num(event.at, Date.now(), 0, 4102444800000)), provider: str(event.provider, 120), model: str(event.model, 200),
        agent: str(event.agent, 120), intensity: normalizeIntensity(event.intensity), skills: arr(event.skills, 20).map((x) => str(x, 64)).filter(Boolean),
        protocol: event.protocol ? normalizeProtocol(event.protocol) : "",
        tokens: Math.round(num(event.tokens, 0, 0, 1e9)),
        promptTokens: Math.round(num(event.promptTokens ?? event.inputTokens, 0, 0, 1e9)),
        inputTokens: Math.round(num(event.inputTokens ?? event.promptTokens, 0, 0, 1e9)),
        completionTokens: Math.round(num(event.completionTokens ?? event.outputTokens, 0, 0, 1e9)),
        outputTokens: Math.round(num(event.outputTokens ?? event.completionTokens, 0, 0, 1e9)),
        reasoningTokens: Math.round(num(event.reasoningTokens, 0, 0, 1e9)), cachedTokens: Math.round(num(event.cachedTokens, 0, 0, 1e9)), toolCalls: Math.round(num(event.toolCalls, 0, 0, 1000)),
        contextTokens: Math.round(num(event.contextTokens ?? event.inputContextTokens, 0, 0, TOKEN_LIMITS.input.max)),
        maxOutputTokens: Math.round(num(event.maxOutputTokens, 0, 0, TOKEN_LIMITS.output.max)),
        effectiveMaxOutputTokens: Math.round(num(event.effectiveMaxOutputTokens, 0, 0, TOKEN_LIMITS.output.max)),
        estimatedInputTokens: Math.round(num(event.estimatedInputTokens, 0, 0, 1e9)),
        inputTruncated: event.inputTruncated === true,
        durationMs: Math.round(num(event.durationMs, 0, 0, 86400000)), estimatedCost: num(event.estimatedCost, 0, 0, 1e9), estimated: event.estimated !== false
      } : null).filter(Boolean).slice(-2000)
    };
  }
  function redactExportValue(value, key = "", depth = 0) {
    if (depth > 20) return null;
    if (typeof value === "string") {
      if (/^(id|agentId|providerId|folderId|promptId|assetId|activeAgentId|activeConversationId|selectedConversationFolderId|activeCodeProjectId|activeFileId|summaryMessageId)$/.test(key)) return value;
      if (/^(apiKey|authHeader|token|refreshToken|clientSecret|password|secret)$/i.test(key)) return "";
      return redactCodeSecrets(value);
    }
    if (Array.isArray(value)) return value.map((item) => redactExportValue(item, key, depth + 1));
    if (value && typeof value === "object") {
      const out = {};
      for (const [childKey, item] of Object.entries(value)) out[childKey] = redactExportValue(item, childKey, depth + 1);
      return out;
    }
    return value;
  }
  function exportState(state) {
    const clean = redactExportValue(normalizeState(state));
    clean.support = defaultSupport();
    if (clean.companion) clean.companion.token = "";
    for (const provider of clean.providers) provider.apiKey = "";
    for (const server of clean.mcpServers) server.authHeader = "";
    for (const project of clean.codeProjects) {
      delete project.loadReport;
      project.files = project.files.filter((f) => !isSecretCodePath(f.path))
        .map((f) => ({ ...f, content: redactCodeSecrets(f.content), draft: redactCodeSecrets(f.draft) }));
      project.checkpoints = []; project.log = [];
      const kept = new Set(project.files.map((f) => f.id));
      project.openFileIds = project.openFileIds.filter((fileId) => kept.has(fileId));
      if (!kept.has(project.activeFileId)) project.activeFileId = project.openFileIds[0] || (project.files[0] && project.files[0].id) || "";
    }
    return { app: "AgentForge", exportedAt: new Date().toISOString(), version: 1, state: clean };
  }
  function parseImport(text) {
    if (typeof text !== "string" || text.length > LIMITS.importBytes) throw new Error("Import file is too large.");
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("Import file is not valid JSON."); }
    let raw = null;
    if (parsed && parsed.app === "AgentForge" && parsed.state && typeof parsed.state === "object" && !Array.isArray(parsed.state)) raw = parsed.state;
    else if (parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
      (Array.isArray(parsed.providers) || Array.isArray(parsed.agents)) &&
      (Array.isArray(parsed.conversations) || Array.isArray(parsed.memories) || Array.isArray(parsed.settings) || parsed.settings)) raw = parsed;
    if (!raw) throw new Error("Import file is not an AgentForge backup.");
    const state = normalizeState(raw);
    state.support = defaultSupport();
    if (state.companion) { state.companion.token = ""; state.companion.status = "not-paired"; state.companion.requests = []; state.companion.approvals = []; }
    for (const provider of state.providers) provider.apiKey = "";
    for (const server of state.mcpServers) server.authHeader = "";
    for (const project of state.codeProjects) {
      project.files = project.files.filter((f) => !isSecretCodePath(f.path))
        .map((f) => ({ ...f, content: redactCodeSecrets(f.content), draft: redactCodeSecrets(f.draft) }));
      project.checkpoints = project.checkpoints.map((cp) => ({ ...cp, files: cp.files.filter((f) => !isSecretCodePath(f.path))
        .map((f) => ({ ...f, content: redactCodeSecrets(f.content), draft: redactCodeSecrets(f.draft) })) }));
    }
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
      let value = parseUnary();
      for (;;) { skip(); if (source[pos] === "*") { pos++; value *= parseUnary(); } else if (source[pos] === "/") { pos++; value /= parseUnary(); } else if (source[pos] === "%") { pos++; value %= parseUnary(); } else return value; }
    }
    function parsePower() {
      const base = parsePrimary();
      skip();
      if (source[pos] === "^") { pos++; return Math.pow(base, parseUnary()); }
      return base;
    }
    function parseUnary() {
      skip();
      if (source[pos] === "+") { pos++; return parseUnary(); }
      if (source[pos] === "-") { pos++; return -parseUnary(); }
      return parsePower();
    }
    function parsePrimary() {
      skip();
      if (source[pos] === "(") { pos++; const value = parseExpression(); skip(); if (source[pos++] !== ")") throw new Error("Missing closing parenthesis."); return value; }
      const number = /^(?:[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?|[0-9]*\.?[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(source.slice(pos));
      if (number) { pos += number[0].length; return Number(number[0].replace(/,/g, "")); }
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
    if (message.error) throw new Error(redactCodeSecrets(str(message.error.message, 1000, "MCP server error.")));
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
      this.controllers = new Set();
      this.protocolVersion = "";
      this.closed = false;
    }
    close() {
      this.closed = true;
      for (const controller of this.controllers) controller.abort(new Error("MCP client closed."));
      this.controllers.clear();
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
      this.controllers.add(controller);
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
        if (this.protocolVersion) headers["MCP-Protocol-Version"] = this.protocolVersion;
        const response = await this.fetchImpl(this.server.url, {
          method: "POST", headers, signal: controller.signal,
          body: JSON.stringify({ jsonrpc: "2.0", ...(requestId === undefined ? {} : { id: requestId }), method, params: params || {} })
        });
        const session = response.headers && response.headers.get ? response.headers.get("mcp-session-id") : "";
        if (session) this.sessionId = str(session, 500);
        let text;
        if (response.body && typeof response.body.getReader === "function") {
          const reader = response.body.getReader(); const decoder = new TextDecoder();
          let total = 0; text = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > 5 * 1024 * 1024) { await reader.cancel(); throw new Error("MCP response is too large."); }
            text += decoder.decode(value, { stream: true });
          }
          text += decoder.decode();
        } else {
          text = await response.text();
          if (text.length > 5 * 1024 * 1024) throw new Error("MCP response is too large.");
        }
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
        this.controllers.delete(controller);
        if (this.controller === controller) this.controller = null;
      }
    }
    async initialize(signal) {
      const result = await this.request("initialize", {
        protocolVersion: "2025-03-26", capabilities: {},
        clientInfo: { name: "AgentForge", version: "1.2.18" }
      }, signal);
      this.protocolVersion = str(result && result.protocolVersion, 40, "2025-03-26");
      await this.request("notifications/initialized", {}, signal).catch(() => null);
      return result;
    }
    async listTools(signal) {
      const tools = []; let cursor = "";
      for (let page = 0; page < 10; page++) {
        const result = await this.request("tools/list", cursor ? { cursor } : {}, signal);
        if (result && Array.isArray(result.tools)) tools.push(...result.tools.slice(0, 500));
        cursor = result && typeof result.nextCursor === "string" ? result.nextCursor.slice(0, 1000) : "";
        if (!cursor || tools.length >= 500) break;
      }
      return normalizeMcpServer({ ...this.server, tools }).tools;
    }
    async callTool(name, args, signal) {
      if (!/^[A-Za-z0-9_.:-]{1,200}$/.test(String(name || ""))) throw new Error("Invalid MCP tool name.");
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("MCP tool arguments must be a JSON object.");
      let encoded;
      try { encoded = JSON.stringify(args); } catch { throw new Error("MCP tool arguments must be JSON-serializable."); }
      if (!encoded || encoded.length > 100000) throw new Error("MCP tool arguments are too large.");
      return this.request("tools/call", { name, arguments: args }, signal);
    }
  }
  function estimateTokens(text) {
    const value = String(text ?? "");
    if (!value) return 0;
    // Script-aware rough estimate: CJK characters cost about one token
    // each, other text about four characters per token. Always an estimate.
    let cjk = 0;
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x9fff) ||
          (code >= 0xac00 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xfaff)) cjk++;
    }
    return Math.max(1, Math.ceil(cjk + (value.length - cjk) / 4));
  }
  function demoReply(prompt, context = {}) {
    const text = str(prompt, 20000).trim();
    const calc = /(?:calculate|compute|what is)\s+([0-9+\-*/%^().,\s_a-z]+)\??$/i.exec(text);
    if (calc) {
      try { return `Result: ${calculate(calc[1])}`; } catch { /* Continue with general reply. */ }
    }
    if (/\b(time|date|today)\b/i.test(text)) return `Current local date and time: ${new Date().toLocaleString("en-GB")}.`;
    const memory = context.memories && context.memories.length ? `\n\nRelevant memory:\n${context.memories.map((m) => `- ${m.text}`).join("\n")}` : "";
    const docs = context.documents && context.documents.length ? `\n\nRelevant knowledge:\n${context.documents.map((d) => `- ${d.title}: ${d.chunk.slice(0, 500)}`).join("\n")}` : "";
    return `Offline Demo response\n\nI received your request: "${text.slice(0, 500)}"\n\nConnect a supported provider or a local model server in Settings for model-generated answers. Memory, knowledge search, tasks, workflows, built-in tools, and MCP tools remain available without an account.${memory}${docs}`;
  }
  /* Streaming + tool calling: incremental parsers shared by OpenAI-compatible
     (SSE) and Ollama (NDJSON) providers. All provider output is untrusted and
     bounded before it reaches the UI or a tool executor. */
  function createSseParser(onEvent) {
    let buffer = "";
    const emit = (block) => {
      const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
      if (!data) return;
      if (data === "[DONE]") { onEvent(null); return; }
      try { onEvent(JSON.parse(data)); } catch { /* Ignore malformed events. */ }
    };
    return {
      push(chunk) {
        buffer += String(chunk || "");
        if (buffer.length > 1024 * 1024) buffer = buffer.slice(-1024 * 1024);
        let match;
        while ((match = /\r?\n\r?\n/.exec(buffer))) {
          emit(buffer.slice(0, match.index));
          buffer = buffer.slice(match.index + match[0].length);
        }
      },
      flush() { if (buffer.trim()) emit(buffer); buffer = ""; }
    };
  }
  function createNdjsonParser(onEvent) {
    let buffer = "";
    const emit = (line) => {
      const text = line.trim();
      if (!text) return;
      try { onEvent(JSON.parse(text)); } catch { /* Ignore malformed lines. */ }
    };
    return {
      push(chunk) {
        buffer += String(chunk || "");
        if (buffer.length > 1024 * 1024) buffer = buffer.slice(-1024 * 1024);
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          emit(buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
        }
      },
      flush() { emit(buffer); buffer = ""; }
    };
  }
  function toolCallFragments(event, providerType) {
    const fragments = [];
    const raw = providerType === "ollama"
      ? event && event.message && event.message.tool_calls
      : event && event.choices && event.choices[0] && event.choices[0].delta && event.choices[0].delta.tool_calls;
    if (!Array.isArray(raw)) return fragments;
    raw.slice(0, 16).forEach((call, position) => {
      if (!call || typeof call !== "object") return;
      const fn = call.function && typeof call.function === "object" ? call.function : {};
      fragments.push({
        index: Number.isInteger(call.index) ? Math.min(15, Math.max(0, call.index)) : position,
        id: str(call.id, 100),
        name: str(fn.name, 128),
        argsDelta: typeof fn.arguments === "string" ? fn.arguments.slice(0, 20000)
          : fn.arguments && typeof fn.arguments === "object" ? JSON.stringify(fn.arguments).slice(0, 20000) : ""
      });
    });
    return fragments;
  }
  function normalizeUsage(raw) {
    if (!raw || typeof raw !== "object") return null;
    const response = raw.response && typeof raw.response === "object" ? raw.response : null;
    const message = raw.message && typeof raw.message === "object" ? raw.message : null;
    const u = (response && response.usage) || (message && message.usage) || (raw.usage && typeof raw.usage === "object" ? raw.usage : raw);
    const meta = raw.usageMetadata && typeof raw.usageMetadata === "object" ? raw.usageMetadata : null;
    const pick = (...values) => { for (const v of values) if (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0) return Math.round(Number(v)); return 0; };
    const anthropicCacheCreation = pick(u.cache_creation_input_tokens);
    const anthropicCacheRead = pick(u.cache_read_input_tokens);
    const isAnthropicUsage = u.cache_creation_input_tokens !== undefined || u.cache_read_input_tokens !== undefined || u.output_tokens_details !== undefined && u.input_tokens !== undefined && u.total_tokens === undefined;
    let promptTokens = pick(u.prompt_tokens, u.input_tokens, meta && meta.promptTokenCount, raw.prompt_eval_count, u.tokens && u.tokens.input_tokens);
    if (isAnthropicUsage) promptTokens += anthropicCacheCreation + anthropicCacheRead;
    if (meta && meta.toolUsePromptTokenCount) promptTokens += pick(meta.toolUsePromptTokenCount);
    const pickPositive = (...values) => { for (const v of values) if (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0) return Math.round(Number(v)); return 0; };
    const reasoningTokens = pickPositive(
      u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens,
      u.output_tokens_details && u.output_tokens_details.reasoning_tokens,
      u.output_tokens_details && u.output_tokens_details.thinking_tokens,
      meta && meta.thoughtsTokenCount);
    let completionTokens = pick(u.completion_tokens, u.output_tokens, meta && meta.candidatesTokenCount, raw.eval_count, u.tokens && u.tokens.output_tokens);
    if (meta && meta.thoughtsTokenCount) completionTokens += pick(meta.thoughtsTokenCount);
    const totalTokens = pick(u.total_tokens, meta && meta.totalTokenCount, promptTokens + completionTokens);
    if (!totalTokens && !promptTokens && !completionTokens) return null;
    const cost = Number(u.cost ?? u.total_cost ?? raw.cost);
    return { promptTokens, inputTokens: promptTokens, completionTokens, outputTokens: completionTokens,
      totalTokens: totalTokens || promptTokens + completionTokens,
      reasoningTokens,
      cachedTokens: pickPositive(u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens,
        u.input_tokens_details && u.input_tokens_details.cached_tokens,
        u.prompt_cache_hit_tokens, anthropicCacheRead, meta && meta.cachedContentTokenCount),
      cost: Number.isFinite(cost) && cost >= 0 ? cost : null };
  }
  function streamEventDelta(event, providerType) {
    const empty = { content: "", reasoning: "", fragments: [], done: false, usage: null, error: null, finishReason: "" };
    if (!event || typeof event !== "object") return { ...empty, done: true };
    const adapter = ADAPTER_PROTOCOLS[providerType] ? providerType : protocolInfo(providerType).adapter;
    const streamError = (data) => {
      if (!data) return null;
      const err = data.error && typeof data.error === "object" ? data.error : data;
      const message = str(err.message || data.message || (typeof data.error === "string" ? data.error : ""), 1000);
      return message ? { message, type: str(err.type || err.code || err.status, 120) } : null;
    };
    if (adapter === "openai-responses") {
      const fragments = [];
      const index = Math.min(15, Math.max(0, Number(event.output_index) || 0));
      if (event.type === "response.output_item.added" && event.item && event.item.type === "function_call") {
        fragments.push({ index, id: str(event.item.call_id || event.item.id, 100), name: str(event.item.name, 128), argsDelta: "" });
      }
      if (event.type === "response.function_call_arguments.delta") {
        fragments.push({ index, id: "", name: "", argsDelta: str(event.delta, 20000) });
      }
      if (event.type === "response.function_call_arguments.done") {
        fragments.push({ index, id: "", name: str(event.name, 128), argsDelta: "", argsReplace: str(event.arguments, 100000) });
      }
      if (event.type === "response.output_item.done" && event.item && event.item.type === "function_call") {
        fragments.push({ index, id: str(event.item.call_id || event.item.id, 100), name: str(event.item.name, 128), argsDelta: "", argsReplace: str(event.item.arguments, 100000) });
      }
      const terminal = ["response.completed", "response.incomplete", "response.failed"].includes(event.type);
      const error = event.type === "error" ? streamError(event)
        : event.type === "response.failed" ? streamError(event.response || event)
        : event.type === "response.incomplete" && event.response && event.response.incomplete_details
          ? { message: `Response incomplete: ${str(event.response.incomplete_details.reason, 200) || "unknown reason"}.`, type: "incomplete" }
          : null;
      return {
        content: ["response.output_text.delta", "response.refusal.delta"].includes(event.type) ? str(event.delta, LIMITS.text) : "",
        reasoning: ["response.reasoning_summary_text.delta", "response.reasoning_text.delta"].includes(event.type) ? str(event.delta, LIMITS.text) : "",
        fragments, done: terminal || event.type === "error",
        usage: normalizeUsage(event), error,
        finishReason: event.response && event.response.status ? str(event.response.status, 80) : ""
      };
    }
    if (adapter === "anthropic-messages") {
      const delta = event.delta || {};
      const fragments = [];
      if (event.type === "content_block_start" && event.content_block && event.content_block.type === "tool_use") {
        const initialInput = event.content_block.input && Object.keys(event.content_block.input).length ? JSON.stringify(event.content_block.input) : "";
        fragments.push({ index: Math.min(15, Math.max(0, event.index || 0)), id: str(event.content_block.id, 100), name: str(event.content_block.name, 128), argsDelta: initialInput });
      }
      if (event.type === "content_block_delta" && delta.type === "input_json_delta") fragments.push({ index: Math.min(15, Math.max(0, event.index || 0)), id: "", name: "", argsDelta: str(delta.partial_json, 20000) });
      return { content: event.type === "content_block_delta" && delta.type === "text_delta" ? str(delta.text, LIMITS.text) : "",
        reasoning: event.type === "content_block_delta" && delta.type === "thinking_delta" ? str(delta.thinking, LIMITS.text) : "",
        fragments, done: event.type === "message_stop" || event.type === "error", usage: normalizeUsage(event),
        error: event.type === "error" ? streamError(event) : null,
        finishReason: str(delta.stop_reason || (event.message && event.message.stop_reason), 80) };
    }
    if (adapter === "gemini-generate-content") {
      const candidate = event.candidates && event.candidates[0] || {};
      const parts = candidate.content && candidate.content.parts || [];
      return { content: parts.filter((part) => !part.thought).map((part) => part.text || "").join("").slice(0, LIMITS.text),
        reasoning: parts.filter((part) => part.thought).map((part) => part.text || "").join("").slice(0, LIMITS.text),
        fragments: parts.filter((part) => part.functionCall).map((part, index) => ({ index, id: str(part.functionCall.id, 100) || `call-${index + 1}`, name: str(part.functionCall.name, 128), argsDelta: "", argsReplace: JSON.stringify(part.functionCall.args || {}), thoughtSignature: str(part.thoughtSignature, 100000) })),
        done: Boolean(candidate.finishReason), usage: normalizeUsage(event), error: streamError(event),
        finishReason: str(candidate.finishReason, 80) };
    }
    if (adapter === "cohere-chat") {
      const delta = event.delta || {};
      const content = delta.message && Array.isArray(delta.message.content) ? delta.message.content.map((part) => part.text || "").join("") : str(delta.message && delta.message.content, LIMITS.text);
      const calls = delta.message && (delta.message.tool_calls || delta.message.toolCalls) || [];
      const thinkingParts = delta.message && Array.isArray(delta.message.content)
        ? delta.message.content.filter((part) => part && (part.type === "thinking" || part.thinking)).map((part) => part.thinking || part.text || "").join("") : "";
      return { content, reasoning: thinkingParts.slice(0, LIMITS.text), fragments: calls.map((call, index) => ({ index, id: str(call.id, 100), name: str(call.function && call.function.name || call.name, 128), argsDelta: typeof (call.function && call.function.arguments) === "string" ? call.function.arguments : "" })),
        done: event.type === "message-end", usage: normalizeUsage(event), error: streamError(event), finishReason: str(delta.finish_reason, 80) };
    }
    if (adapter === "bedrock-converse") {
      const delta = event.contentBlockDelta && event.contentBlockDelta.delta || {};
      return { content: str(delta.text, LIMITS.text),
        reasoning: str(delta.reasoningContent && delta.reasoningContent.text, LIMITS.text), fragments: delta.toolUse ? [{ index: Math.min(15, Math.max(0, event.contentBlockIndex || 0)), id: "", name: "", argsDelta: str(delta.toolUse.input, 20000) }] : [],
        done: Boolean(event.messageStop), usage: normalizeUsage(event), error: streamError(event), finishReason: str(event.messageStop && event.messageStop.stopReason, 80) };
    }
    let content = "";
    let reasoning = "";
    /* Reasoning models stream thinking in delta.reasoning /
       delta.reasoning_content (DeepSeek, GLM and other gateways) or
       message.thinking (Ollama). It is progress, never the answer:
       surface it separately so a long thinking stream is not a blank
       screen and a reasoning-only reply is diagnosable. */
    const reasoningText = (value) => typeof value === "string" ? value
      : Array.isArray(value) ? value.map((part) => part && typeof (part.text || part.thinking) === "string" ? (part.text || part.thinking) : "").join("") : "";
    if (adapter === "ollama") {
      content = str(event.message && event.message.content, LIMITS.text);
      reasoning = reasoningText(event.message && event.message.thinking);
    } else {
      const choice = event.choices && event.choices[0] || {};
      const delta = choice.delta || choice.message || {};
      if (typeof delta.content === "string") content = delta.content;
      else if (Array.isArray(delta.content)) {
        content = delta.content.filter((part) => !(part && ["reasoning", "thinking"].includes(part.type)))
          .map((part) => part && typeof part.text === "string" ? part.text : "").join("");
        reasoning += delta.content.filter((part) => part && ["reasoning", "thinking"].includes(part.type))
          .map((part) => part.text || part.thinking || "").join("");
      }
      reasoning += reasoningText(delta.reasoning) + reasoningText(delta.reasoning_content) + reasoningText(delta.thinking);
      if (typeof delta.refusal === "string") content += delta.refusal;
    }
    const choice = event.choices && event.choices[0] || {};
    return { content: content.slice(0, LIMITS.text), reasoning: reasoning.slice(0, LIMITS.text), fragments: toolCallFragments(event, adapter),
      done: adapter === "ollama" ? event.done === true : Boolean(choice.finish_reason),
      usage: normalizeUsage(event), error: streamError(event),
      finishReason: str(choice.finish_reason || event.done_reason, 80) };
  }
  function mergeToolCallFragments(calls, fragments) {
    for (const fragment of fragments) {
      let call = calls[fragment.index];
      if (!call) call = calls[fragment.index] = { id: "", name: "", argumentsText: "" };
      if (fragment.id) call.id = fragment.id;
      if (fragment.name) call.name = (call.name && fragment.name.startsWith(call.name) ? fragment.name : call.name + fragment.name).slice(0, 128);
      if (typeof fragment.argsReplace === "string" && fragment.argsReplace) call.argumentsText = fragment.argsReplace.slice(0, 100000);
      else if (fragment.argsDelta) call.argumentsText = (call.argumentsText + fragment.argsDelta).slice(0, 100000);
      if (fragment.thoughtSignature) call.thoughtSignature = str(fragment.thoughtSignature, 100000);
    }
    return calls;
  }
  function normalizeToolCalls(calls) {
    const seen = new Set();
    return (Array.isArray(calls) ? calls : []).filter(Boolean).slice(0, 16).map((call, index) => {
      let callId = /^[A-Za-z0-9_-]{1,100}$/.test(call.id || "") ? call.id : `call-${index + 1}`;
      while (seen.has(callId)) callId = `${callId}-x`;
      seen.add(callId);
      return { id: callId, name: str(call.name, 128).trim(), argumentsText: str(call.argumentsText, 100000), ...(call.thoughtSignature ? { thoughtSignature: str(call.thoughtSignature, 100000) } : {}) };
    }).filter((call) => /^[A-Za-z0-9_-]{1,128}$/.test(call.name));
  }
  function parseToolArguments(argumentsText) {
    const text = str(argumentsText, 100000).trim();
    if (!text) return {};
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("Tool arguments are not valid JSON."); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Tool arguments must be a JSON object.");
    return parsed;
  }
  function builtinToolDefinitions() {
    const tool = (name, description, properties, required) => ({
      type: "function",
      function: { name, description, parameters: { type: "object", properties, required: required || [], additionalProperties: false } }
    });
    return [
      tool("calculator", "Evaluate a safe arithmetic expression.", { expression: { type: "string" } }, ["expression"]),
      tool("current_datetime", "Get the current local date, time, and time zone.", {}),
      tool("text_transform", "Transform text: uppercase, lowercase, title, trim-lines, or word-count.", { text: { type: "string" }, mode: { type: "string" } }, ["text", "mode"]),
      tool("search_memory", "Search the user's saved local memories.", { query: { type: "string" } }, ["query"]),
      tool("search_knowledge", "Search the user's local knowledge documents.", { query: { type: "string" } }, ["query"]),
      tool("save_memory", "Save a fact to persistent local memory. Requires user approval.", { text: { type: "string" } }, ["text"]),
      tool("create_task", "Create a task in the local task list. Requires user approval.", { title: { type: "string" }, notes: { type: "string" } }, ["title"]),
      tool("code_list_files", "List files in the active Code Studio project with sizes and unsaved-draft flags. Read-only.", {}),
      tool("code_read_file", "Read a Code Studio project file with line numbers. Secret-like files are blocked and secret-like text is redacted. Read-only.", { path: { type: "string" }, offset: { type: "number" }, limit: { type: "number" } }, ["path"]),
      tool("code_search", "Search the active Code Studio project for text. Returns path, line, and preview. Read-only.", { query: { type: "string" } }, ["query"]),
      tool("code_problems", "Run local static checks on the active Code Studio project (JSON, brackets, secret-like content, missing tests). Read-only; not a compiler.", {}),
      tool("code_edit_file", "Edit a Code Studio file by exact text replacement. oldText must match exactly once unless replaceAll is true. Creates a checkpoint and an unsaved draft; requires user approval.", { path: { type: "string" }, oldText: { type: "string" }, newText: { type: "string" }, replaceAll: { type: "boolean" } }, ["path", "oldText", "newText"]),
      tool("code_write_file", "Create a new Code Studio file, or overwrite only when overwrite is true. Secret-like paths are blocked. Creates a checkpoint and an unsaved draft; requires user approval.", { path: { type: "string" }, content: { type: "string" }, overwrite: { type: "boolean" } }, ["path", "content"]),
      tool("code_run_command", "Desktop only: run one allowlisted test/build command (no shell) in the project workspace folder with a timeout and native approval. Returns exit code and capped output. On Android/browser this returns an error; use the command planner or an approved MCP tool there.", { command: { type: "string" }, timeoutSeconds: { type: "number" } }, ["command"])
    ];
  }
  /* Skills, provider presets, and work-intensity modes. Skills are
     declarative instructions only: they never carry executable code, never
     bypass tool approval, and external skills keep their own source/license. */
  const SKILL_PERMISSIONS = new Set(["filesystem.read","filesystem.write","network.read","network.write","process.execute","media.read","media.write","memory.read","memory.write","task.write"]);
  const SKILL_SECRET = /(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|api[_-]?key\s*[:=]\s*["'][^"']{8,}["']|password\s*[:=]\s*["'][^"']{4,}["'])/i;
  const SKILL_UNSAFE = /(?:<script\b|<iframe\b|javascript:|data:text\/html|\son\w+\s*=)/i;
  function cloneJson(value) { return JSON.parse(JSON.stringify(value)); }
  function scanUnsafeKeys(value, depth = 0) {
    if (depth > 30) throw new Error("Import is nested too deeply.");
    if (Array.isArray(value)) { if (value.length > 5000) throw new Error("Import array is too large."); value.forEach((item) => scanUnsafeKeys(item, depth + 1)); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error(`Unsafe key: ${key}`);
      scanUnsafeKeys(item, depth + 1);
    }
  }
  function skillText(value, max, label) {
    if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`Invalid ${label}.`);
    if (SKILL_SECRET.test(value)) throw new Error(`Secret-like value in ${label}.`);
    return value;
  }
  function compareVersions(a, b) {
    const pa = String(a || "0.0.0").split("-")[0].split(".").map(Number);
    const pb = String(b || "0.0.0").split("-")[0].split(".").map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return Math.sign((pa[i] || 0) - (pb[i] || 0));
    return 0;
  }
  function validateSkillManifest(manifest) {
    scanUnsafeKeys(manifest);
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) || manifest.schemaVersion !== 1) throw new Error("Unsupported skill schema.");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id || "") || manifest.id.length > 64 || manifest.name !== manifest.id) throw new Error("Invalid skill id/name.");
    skillText(manifest.displayName, 120, "displayName"); skillText(manifest.description, 1024, "description"); skillText(manifest.category, 60, "category");
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version || "")) throw new Error("Invalid skill version.");
    const source = manifest.source || { type: "first-party", name: "A.R.J", url: "https://github.com/ARJ-CODEX", license: "Proprietary A.R.J License", reviewStatus: "verified" };
    if (!source || typeof source !== "object" || !["first-party", "external"].includes(source.type)) throw new Error("Invalid skill source.");
    skillText(source.name, 120, "source name"); skillText(source.license, 160, "source license");
    let sourceUrl; try { sourceUrl = new URL(source.url); } catch { throw new Error("Invalid source URL."); }
    if (sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password) throw new Error("Source URL must be credential-free HTTPS.");
    if (source.type === "first-party") {
      if (manifest.owner !== "A.R.J" || manifest.homepage !== "https://github.com/ARJ-CODEX" || manifest.license !== "Proprietary A.R.J License" || source.name !== "A.R.J" || source.reviewStatus !== "verified") throw new Error("Invalid first-party owner, homepage, license, or review status.");
    } else {
      if (manifest.owner === "A.R.J" || source.name === "A.R.J") throw new Error("External skills must not claim first-party ownership.");
      skillText(manifest.owner, 120, "owner"); skillText(manifest.license, 160, "license");
      if (!["reviewed", "unreviewed"].includes(source.reviewStatus)) throw new Error("Invalid external review status.");
    }
    if (manifest.entrypoint !== "SKILL.md") throw new Error("Skill entrypoint must be SKILL.md.");
    for (const key of ["tags", "triggers", "tools", "permissions", "examples", "tests"]) if (!Array.isArray(manifest[key])) throw new Error(`Invalid ${key}.`);
    if (manifest.tags.length > 20 || manifest.triggers.length > 20 || manifest.tools.length > 64 || manifest.permissions.length > 32 || manifest.examples.length > 20 || manifest.tests.length > 50) throw new Error("Skill manifest is too large.");
    manifest.tags.forEach((tag) => skillText(tag, 40, "tag"));
    manifest.triggers.forEach((trigger) => skillText(trigger, 500, "trigger"));
    if (!manifest.inputs || manifest.inputs.type !== "object" || !manifest.outputs || manifest.outputs.type !== "object") throw new Error("Invalid input/output schema.");
    for (const tool of manifest.tools) {
      if (!tool || !/^[A-Za-z0-9_.:*-]{1,128}$/.test(tool.name || "") || !["builtin", "mcp"].includes(tool.kind) || !["read", "write", "external", "destructive"].includes(tool.permission) || tool.approval !== "always" || typeof tool.required !== "boolean") throw new Error("Invalid tool declaration.");
    }
    for (const permission of manifest.permissions) if (!SKILL_PERMISSIONS.has(permission)) throw new Error(`Unknown permission: ${permission}`);
    const safety = manifest.safety;
    if (!safety || safety.declarativeOnly !== true || safety.executableCode !== false || safety.secretsAllowed !== false || safety.toolApproval !== "always" || safety.destructiveActions !== "explicit-confirmation") throw new Error("Unsafe skill safety declaration.");
    return cloneJson({ ...manifest, source });
  }
  function validateSkillInstructions(text, skillId) {
    skillText(text, 30000, "instructions");
    if (SKILL_UNSAFE.test(text)) throw new Error("Unsafe active content in instructions.");
    if (!text.startsWith("---\n") || !text.includes(`\nname: ${skillId}\n`) || !text.includes("\ndescription:")) throw new Error("SKILL.md frontmatter does not match manifest.");
    return text;
  }
  function parseSkillPack(input) {
    const text = typeof input === "string" ? input : JSON.stringify(input);
    if (!text || text.length > 5 * 1024 * 1024) throw new Error("Skill pack is too large.");
    let pack; try { pack = typeof input === "string" ? JSON.parse(input) : cloneJson(input); } catch { throw new Error("Skill pack is not valid JSON."); }
    scanUnsafeKeys(pack);
    if (!pack || pack.app !== "AgentForge" || pack.type !== "skill-pack" || pack.version !== 1) throw new Error("Unsupported skill pack.");
    skillText(pack.owner, 120, "pack owner"); skillText(pack.license, 160, "pack license");
    if (!Array.isArray(pack.skills) || !pack.skills.length || pack.skills.length > LIMITS.skills) throw new Error("Skill pack is empty or too large.");
    const seen = new Set();
    const skills = pack.skills.map((entry) => {
      if (!entry || typeof entry !== "object") throw new Error("Invalid skill entry.");
      const manifest = validateSkillManifest(entry.manifest);
      if (seen.has(manifest.id)) throw new Error(`Duplicate skill: ${manifest.id}`);
      seen.add(manifest.id);
      return { manifest, instructions: validateSkillInstructions(entry.instructions, manifest.id) };
    });
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pack.packVersion || "")) throw new Error("Invalid pack version.");
    return { app: "AgentForge", type: "skill-pack", version: 1, packId: skillText(pack.packId, 100, "packId"), name: skillText(pack.name, 120, "name"), packVersion: pack.packVersion, owner: pack.owner, homepage: typeof pack.homepage === "string" && pack.homepage.startsWith("https://") ? pack.homepage : "https://github.com/ARJ-CODEX", license: pack.license, exportedAt: new Date().toISOString(), skills };
  }
  function emptySkillsState() { return { version: 1, installed: {}, globalEnabled: {}, agentEnabled: {}, autoInvoke: {}, permissionPolicy: {}, scope: {}, activity: [] }; }
  function normalizeSkillsState(raw) {
    const clean = emptySkillsState();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return clean;
    const installed = raw.installed && typeof raw.installed === "object" && !Array.isArray(raw.installed) ? raw.installed : {};
    for (const [skillId, entry] of Object.entries(installed).slice(0, LIMITS.skills)) {
      if (!/^[a-z0-9-]+$/.test(skillId) || !entry || typeof entry !== "object") continue;
      try {
        const pack = parseSkillPack({ app: "AgentForge", type: "skill-pack", version: 1, packId: "installed", name: "Installed", packVersion: "1.0.0", owner: "A.R.J", license: "Proprietary A.R.J License", skills: [entry] });
        const skill = pack.skills[0];
        if (skill.manifest.id !== skillId) continue;
        clean.installed[skillId] = { ...skill, installedAt: str(entry.installedAt, 40), source: skill.manifest.source.type };
      } catch { /* Drop invalid installed skills; keep the rest of the workspace. */ }
    }
    const globalEnabled = raw.globalEnabled && typeof raw.globalEnabled === "object" ? raw.globalEnabled : {};
    for (const [skillId, value] of Object.entries(globalEnabled)) if (clean.installed[skillId]) clean.globalEnabled[skillId] = value === true;
    const agentEnabled = raw.agentEnabled && typeof raw.agentEnabled === "object" ? raw.agentEnabled : {};
    for (const [agentId, map] of Object.entries(agentEnabled).slice(0, LIMITS.agents)) {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(agentId) || !map || typeof map !== "object") continue;
      clean.agentEnabled[agentId] = {};
      for (const [skillId, value] of Object.entries(map)) if (clean.installed[skillId] && typeof value === "boolean") clean.agentEnabled[agentId][skillId] = value;
    }
    for (const field of ["autoInvoke", "permissionPolicy", "scope"]) {
      clean[field] = {};
      const map = raw[field] && typeof raw[field] === "object" ? raw[field] : {};
      for (const [skillId, value] of Object.entries(map)) {
        if (!clean.installed[skillId]) continue;
        if (field === "autoInvoke") clean[field][skillId] = value !== false;
        else if (field === "permissionPolicy" && ["allow", "ask", "deny"].includes(value)) clean[field][skillId] = value;
        else if (field === "scope" && ["global", "project", "agent"].includes(value)) clean[field][skillId] = value;
      }
    }
    clean.activity = arr(raw.activity, 200).map((item) => item && typeof item === "object" ? { action: str(item.action, 40), skillId: str(item.skillId, 64), at: str(item.at, 40) } : null).filter((item) => item && item.action);
    return clean;
  }
  function logSkill(state, action, skillId) {
    state.activity.unshift({ action, skillId, at: new Date().toISOString() });
    state.activity = state.activity.slice(0, 200);
  }
  function installSkillPack(rawState, input, options = {}) {
    const next = normalizeSkillsState(cloneJson(rawState || emptySkillsState()));
    const pack = parseSkillPack(input);
    const changes = [];
    for (const skill of pack.skills) {
      const skillId = skill.manifest.id;
      const old = next.installed[skillId];
      if (old && !options.replace && compareVersions(skill.manifest.version, old.manifest.version) <= 0) { changes.push({ id: skillId, status: "skipped-current" }); continue; }
      if (!old && Object.keys(next.installed).length >= LIMITS.skills) throw new Error("Skill limit reached. Uninstall a skill first.");
      next.installed[skillId] = { ...skill, installedAt: new Date().toISOString(), source: skill.manifest.source.type };
      if (!(skillId in next.globalEnabled)) next.globalEnabled[skillId] = false;
      changes.push({ id: skillId, status: old ? "updated" : "installed", from: old ? old.manifest.version : null, to: skill.manifest.version });
      logSkill(next, old ? "update" : "install", skillId);
    }
    return { state: next, changes };
  }
  function uninstallSkill(rawState, skillId) {
    const next = normalizeSkillsState(cloneJson(rawState || emptySkillsState()));
    delete next.installed[skillId]; delete next.globalEnabled[skillId]; delete next.autoInvoke[skillId]; delete next.permissionPolicy[skillId]; delete next.scope[skillId];
    for (const map of Object.values(next.agentEnabled)) delete map[skillId];
    logSkill(next, "uninstall", skillId);
    return next;
  }
  function setSkillGlobalEnabled(rawState, skillId, enabled) {
    const next = normalizeSkillsState(cloneJson(rawState || emptySkillsState()));
    if (!next.installed[skillId]) throw new Error("Skill is not installed.");
    next.globalEnabled[skillId] = enabled === true;
    logSkill(next, enabled ? "enable-global" : "disable-global", skillId);
    return next;
  }
  function setSkillAgentEnabled(rawState, agentId, skillId, enabled) {
    const next = normalizeSkillsState(cloneJson(rawState || emptySkillsState()));
    if (!next.installed[skillId]) throw new Error("Skill is not installed.");
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(agentId || "")) throw new Error("Invalid agent id.");
    if (!next.agentEnabled[agentId]) next.agentEnabled[agentId] = {};
    if (enabled === null) delete next.agentEnabled[agentId][skillId];
    else next.agentEnabled[agentId][skillId] = enabled === true;
    logSkill(next, "agent-toggle", skillId);
    return next;
  }
  function skillEffectiveEnabled(rawState, agentId, skillId) {
    const clean = normalizeSkillsState(rawState);
    if (!clean.installed[skillId]) return false;
    const perAgent = agentId && clean.agentEnabled[agentId] ? clean.agentEnabled[agentId][skillId] : undefined;
    return typeof perAgent === "boolean" ? perAgent : clean.globalEnabled[skillId] === true;
  }
  function activeSkillsForAgent(rawState, agentId) {
    const clean = normalizeSkillsState(rawState);
    return Object.values(clean.installed).filter((skill) => skillEffectiveEnabled(clean, agentId, skill.manifest.id));
  }
  function skillCatalogView(catalog, rawState, query = "", category = "", source = "", agentId = "") {
    const clean = normalizeSkillsState(rawState);
    const q = str(query, 200).trim().toLowerCase();
    const entries = new Map();
    for (const item of Array.isArray(catalog) ? catalog : []) if (item && item.id) entries.set(item.id, { ...item });
    for (const skill of Object.values(clean.installed)) {
      const m = skill.manifest;
      if (!entries.has(m.id)) entries.set(m.id, { id: m.id, displayName: m.displayName, version: m.version, description: m.description, category: m.category, tags: m.tags, permissions: m.permissions, owner: m.owner, license: m.license, sourceType: m.source.type, sourceName: m.source.name, reviewStatus: m.source.reviewStatus });
    }
    return [...entries.values()].filter((item) =>
      (!category || item.category === category) && (!source || item.sourceType === source) &&
      (!q || `${item.displayName} ${item.description} ${item.category} ${(item.tags || []).join(" ")}`.toLowerCase().includes(q)))
      .map((item) => {
        const installed = clean.installed[item.id];
        return { ...item, installed: Boolean(installed), installedVersion: installed ? installed.manifest.version : null,
          updateAvailable: Boolean(installed) && compareVersions(item.version, installed.manifest.version) > 0,
          globalEnabled: clean.globalEnabled[item.id] === true,
          agentEnabled: agentId && clean.agentEnabled[agentId] ? clean.agentEnabled[agentId][item.id] : undefined,
          effectiveEnabled: skillEffectiveEnabled(clean, agentId, item.id), autoInvoke: clean.autoInvoke[item.id] !== false, permissionPolicy: clean.permissionPolicy[item.id] || "ask", scope: clean.scope[item.id] || "global" };
      }).sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  function exportInstalledSkills(rawState) {
    const clean = normalizeSkillsState(rawState);
    const skills = Object.values(clean.installed);
    if (!skills.length) throw new Error("No installed skills to export.");
    const firstPartyOnly = skills.every((skill) => skill.manifest.source.type === "first-party");
    return parseSkillPack({ app: "AgentForge", type: "skill-pack", version: 1, packId: "agentforge-installed-skills", name: "AgentForge Installed Skills", packVersion: "1.0.0", owner: firstPartyOnly ? "A.R.J" : "Mixed sources", license: firstPartyOnly ? "Proprietary A.R.J License" : "See each skill license", skills: skills.map(({ manifest, instructions }) => ({ manifest, instructions })) });
  }

  function setSkillPreference(rawState, skillId, field, value) {
    const next = normalizeSkillsState(cloneJson(rawState || emptySkillsState()));
    if (!next.installed[skillId]) throw new Error("Skill is not installed.");
    if (field === "autoInvoke") next.autoInvoke[skillId] = value !== false;
    else if (field === "permissionPolicy" && ["allow", "ask", "deny"].includes(value)) next.permissionPolicy[skillId] = value;
    else if (field === "scope" && ["global", "project", "agent"].includes(value)) next.scope[skillId] = value;
    else throw new Error("Invalid skill preference.");
    logSkill(next, `preference-${field}`, skillId);
    return next;
  }
  function parsePortableSkillMarkdown(text, sourceName = "Imported SKILL.md") {
    const raw = str(text, 30000);
    const nameMatch = /^name:\s*([a-z0-9]+(?:-[a-z0-9]+)*)\s*$/m.exec(raw);
    const descMatch = /^description:\s*(.+)$/m.exec(raw);
    if (!raw.startsWith("---\n") || !nameMatch || !descMatch) throw new Error("Portable SKILL.md needs YAML frontmatter with name and description.");
    const id = nameMatch[1];
    const licenseMatch = /^license:\s*(.+)$/m.exec(raw);
    const manifest = {
      schemaVersion: 1, id, name: id, displayName: id.split("-").map((part) => part[0].toUpperCase() + part.slice(1)).join(" "),
      version: "1.0.0", description: descMatch[1].trim().slice(0, 1024), category: "Imported", tags: ["imported"], owner: "External source",
      homepage: "https://github.com/ARJ-CODEX", license: licenseMatch ? licenseMatch[1].trim().slice(0, 160) : "See source license",
      entrypoint: "SKILL.md", triggers: [descMatch[1].trim().slice(0, 500)],
      inputs: { type: "object", properties: { task: { type: "string" } }, required: ["task"] },
      outputs: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
      tools: [], permissions: [], examples: [], tests: [],
      safety: { declarativeOnly: true, executableCode: false, secretsAllowed: false, networkByDefault: false, destructiveActions: "explicit-confirmation", toolApproval: "always" },
      source: { type: "external", name: str(sourceName, 120, "External source"), url: "https://github.com/ARJ-CODEX", license: licenseMatch ? licenseMatch[1].trim().slice(0, 160) : "See source license", reviewStatus: "unreviewed" }
    };
    return parseSkillPack({ app: "AgentForge", type: "skill-pack", version: 1, packId: `portable-${id}`, name: manifest.displayName, packVersion: "1.0.0", owner: "External source", homepage: "https://github.com/ARJ-CODEX", license: manifest.license, skills: [{ manifest, instructions: raw }] });
  }
  function exportPortableSkill(rawState, skillId) {
    const clean = normalizeSkillsState(rawState);
    const skill = clean.installed[skillId];
    if (!skill) throw new Error("Skill is not installed.");
    return skill.instructions;
  }
  /* Run engine: ordered permission rules, approval ledger, loop guard,
     workspace boundary checks, context compaction, conversation fork and
     staged revert, child-agent planning, layered config, command templates,
     tool-output bounds, and diagnostics. Original A.R.J implementation;
     dependency-free and safe for hostile input. */
  const PERMISSION_EFFECTS = Object.freeze(["allow", "ask", "deny"]);
  const SECRET_RESOURCE = /(^|[\/\\])(\.env(\..*)?|\.envrc|id_(rsa|ed25519|ecdsa|dsa)(\.pub)?|.*\.(pem|key|p12|pfx|keystore|jks|keytab|ovpn|wallet))$|(^|[\/\\._-])(credentials?|secrets?)($|[\/\\._-])/i;
  function isSecretResource(resource) {
    let value = String(resource ?? "").trim();
    if (!value) return false;
    for (let i = 0; i < 3; i++) {
      try {
        const decoded = decodeURIComponent(value);
        if (decoded === value) break;
        value = decoded;
      } catch { break; }
    }
    value = value.replace(/\\/g, "/").replace(/\/+$/, "");
    const variants = [value, value.replace(/[. ]+$/, ""), value.replace(/:[^/]*$/, "")];
    return variants.some((item) => SECRET_RESOURCE.test(item) || isSecretCodePath(item) ||
      /(^|\/)(\.ssh|\.aws|\.gnupg|\.kube)(\/|$)/i.test(item));
  }
  const globCache = new Map();
  // Token kinds: 0 literal char, 1 "?" (one non-separator), 2 "*" (any run
  // without separator), 3 "**" (any run), 4 "**/" (empty or run ending "/").
  function globTokens(p) {
    const cached = globCache.get(p);
    if (cached) return cached;
    const tokens = [];
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === "*") {
        let kind = 2;
        if (p[i + 1] === "*") { i++; kind = p[i + 1] === "/" ? (i++, 4) : 3; }
        // Collapse adjacent stars: "**" absorbs "*", "**/" absorbs both
        // only when it directly follows (a/**/b keeps its slash token).
        const prev = tokens[tokens.length - 1];
        if (prev && (prev.kind === 2 || prev.kind === 3) && kind !== 4) {
          if (kind === 3) prev.kind = 3;
          continue;
        }
        tokens.push({ kind, ch: "" });
      } else if (c === "?") tokens.push({ kind: 1, ch: "" });
      else tokens.push({ kind: 0, ch: c.toLowerCase() });
    }
    if (globCache.size >= 1000) globCache.clear();
    globCache.set(p, tokens);
    return tokens;
  }
  function globMatch(pattern, value) {
    const p = String(pattern ?? "");
    const v = String(value ?? "");
    if (p === "*") return true;
    if (!p || p.length > 1024 || v.length > 8192) return false;
    if ((p.match(/\*/g) || []).length > 64) return false;
    if (!p.includes("*") && !p.includes("?")) return p.toLowerCase() === v.toLowerCase();
    if (p.endsWith("/**") && !p.slice(0, -3).includes("*") && !p.slice(0, -3).includes("?")) {
      const dir = p.slice(0, -3);
      return v.toLowerCase() === dir.toLowerCase() || v.toLowerCase().startsWith(`${dir.toLowerCase()}/`);
    }
    // Iterative DP wildcard match: O(tokens x value), no regex
    // backtracking, so "*a*a*a...b" against long input cannot hang (N3).
    const tokens = globTokens(p);
    const lower = v.toLowerCase();
    let dp = new Uint8Array(v.length + 1);
    dp[0] = 1;
    for (const token of tokens) {
      const next = new Uint8Array(v.length + 1);
      if (token.kind === 0 || token.kind === 1) {
        for (let j = 0; j < v.length; j++) {
          if (!dp[j]) continue;
          const ch = lower[j];
          if (token.kind === 0 ? ch === token.ch : ch !== "/" && ch !== "\\") next[j + 1] = 1;
        }
      } else if (token.kind === 2 || token.kind === 3) {
        for (let j = 0; j <= v.length; j++) {
          next[j] = dp[j] || (j > 0 && next[j - 1] &&
            (token.kind === 3 || (lower[j - 1] !== "/" && lower[j - 1] !== "\\"))) ? 1 : 0;
        }
      } else { // "**/": empty, or any run that ends with "/"
        let prefix = 0;
        for (let j = 0; j <= v.length; j++) {
          next[j] = dp[j] || (j > 0 && lower[j - 1] === "/" && prefix) ? 1 : 0;
          prefix = prefix || dp[j];
        }
      }
      dp = next;
      if (!dp.some(Boolean)) return false;
    }
    return Boolean(dp[v.length]);
  }
  function normalizePermissionRule(rule) {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) return null;
    const action = String(rule.action ?? rule.permission ?? "").trim().slice(0, 64);
    const resourceRaw = rule.resource ?? rule.pattern ?? rule.path;
    const resource = String(resourceRaw ?? "*").trim().slice(0, 512) || "*";
    const effectRaw = String(rule.effect ?? rule.decision ?? "").trim().toLowerCase();
    const denySynonym = /^(deny|denied|denny|block|blocked|forbid|forbidden|reject|rejected|refuse|refused|never)$/.test(effectRaw);
    let effect = PERMISSION_EFFECTS.includes(effectRaw) ? effectRaw : denySynonym ? "deny" : null;
    // An allow rule with no explicit resource must not silently become
    // allow-everything; downgrade it to ask (fail-closed).
    if (effect === "allow" && (resourceRaw === undefined || resourceRaw === null || String(resourceRaw).trim() === "")) effect = "ask";
    if (!action || !effect || !/^[A-Za-z0-9_.:*-]+$/.test(action)) return null;
    if (/[\0\r\n]/.test(resource)) return null;
    const normalized = { action, resource, effect };
    if (rule.exact === true) normalized.exact = true;
    return normalized;
  }
  function normalizePermissionRules(rules, cap = 500) {
    const limit = Math.max(0, Math.min(2000, Math.floor(Number(cap)) || 0)) || 500;
    const list = Array.isArray(rules) ? rules : [];
    // Scan the whole list: slicing the input first could silently drop a
    // deny placed after many allows (H-A). Retention is bounded, but
    // restrictions are never dropped in favour of allows.
    const allows=[];const asks=[];const denies=[];let total=0;
    for (const raw of list) {
      let rule = normalizePermissionRule(raw);
      if (!rule && raw && typeof raw === "object" && !Array.isArray(raw)) {
        const effectRaw = String(raw.effect ?? raw.decision ?? "").trim().toLowerCase();
        if (/deny|denied|denny|block|forbid|reject|refuse|never/.test(effectRaw)) {
          rule = { action: "*", resource: "*", effect: "deny" };
        }
      }
      if (!rule) continue;
      total++;
      const bucket = rule.effect==="deny"?denies:rule.effect==="ask"?asks:allows;
      if (bucket.length < limit) bucket.push(rule);
    }
    if (total <= limit) {
      // Rebuild in original relative order is unnecessary for <=limit only
      // if buckets retained everything; preserve exact order by re-scan.
      const out=[];
      for (const raw of list) {
        let rule=normalizePermissionRule(raw);
        if (!rule && raw && typeof raw==="object" && !Array.isArray(raw)) {
          const e=String(raw.effect ?? raw.decision ?? "").trim().toLowerCase();
          if (/deny|denied|denny|block|forbid|reject|refuse|never/.test(e)) rule={action:"*",resource:"*",effect:"deny"};
        }
        if (rule) out.push(rule);
      }
      return out;
    }
    if (denies.length >= limit) return [{ action:"*", resource:"*", effect:"deny" }];
    const restrictions=[...asks,...denies];
    if (restrictions.length >= limit) {
      return [{ action:"*", resource:"*", effect:"ask" }, ...denies].slice(0,limit);
    }
    return [...allows.slice(0, limit-restrictions.length), ...restrictions];
  }
  function normalizeWorkspaceRoots(value, cap = 50) {
    const limit = Math.max(0, Math.min(200, Math.floor(Number(cap)) || 0)) || 50;
    const list = Array.isArray(value) ? value : typeof value === "string" && value.trim() ? [value] : [];
    const seen = new Set(); const roots = [];
    for (const item of list.slice(0, limit * 4)) {
      if (typeof item !== "string") continue;
      let root = item.trim().slice(0, 1024);
      if (!root || root.includes("\0") || /[\r\n]/.test(root)) continue;
      if (root.length > 1) root = root.replace(/[\/\\]+$/, "") || root;
      const key = root.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key); roots.push(root);
      if (roots.length >= limit) break;
    }
    return roots;
  }
  function normalizeCompactionMeta(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const summarisedCount = Math.round(num(raw.summarisedCount ?? raw.summarizedCount, 0, 0, 1e9));
    const compactedAt = num(raw.compactedAt ?? raw.at, 0, 0, 4102444800000);
    if (!summarisedCount && !compactedAt && !raw.idempotencyKey) return null;
    return {
      label: "summary-checkpoint",
      compactedAt,
      summarisedCount,
      prunedToolOutputs: Math.round(num(raw.prunedToolOutputs, 0, 0, 1e9)),
      tailCount: Math.round(num(raw.tailCount, 0, 0, 1e9)),
      summaryMessageId: str(raw.summaryMessageId, 100),
      idempotencyKey: str(raw.idempotencyKey, 200)
    };
  }
  function normalizeToolOutputs(value, cap = 50) {
    const limit = Math.max(0, Math.min(200, Math.floor(Number(cap)) || 0)) || 50;
    const seen = new Set();
    return arr(value, limit * 4).map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
      const rawText = typeof entry.text === "string" ? entry.text : typeof entry.output === "string" ? entry.output : typeof entry.content === "string" ? entry.content : "";
      const bounded = truncateToolOutput(rawText, { maxLines: 400, maxBytes: 16384 });
      return {
        id: cleanId(entry.id, "tool-output", seen),
        toolName: str(entry.toolName ?? entry.name, 128),
        resource: redactCodeSecrets(str(entry.resource, 512)),
        text: bounded.text,
        truncated: Boolean(entry.truncated) || bounded.truncated,
        createdAt: num(entry.createdAt, Date.now(), 0, 4102444800000)
      };
    }).filter(Boolean).slice(-limit);
  }
  function promptSlug(value, fallbackTitle = "") {
    const slugify = (text) => String(text ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/, "");
    return slugify(value) || slugify(fallbackTitle);
  }
  function dedupePromptSlugs(prompts) {
    const seen = new Set();
    for (const prompt of prompts) {
      if (!prompt.slug) continue;
      let slug = prompt.slug; let suffix = 2;
      while (seen.has(slug)) slug = `${prompt.slug.slice(0, 58)}-${suffix++}`;
      prompt.slug = slug; seen.add(slug);
    }
    return prompts;
  }
  function deepCloneSafe(value, depth = 0, seen = new WeakMap()) {
    if (value === null || typeof value !== "object") return typeof value === "function" || typeof value === "symbol" ? undefined : value;
    if (depth > 20) return undefined;
    if (seen.has(value)) return seen.get(value);
    if (Array.isArray(value)) {
      const out = []; seen.set(value, out);
      for (const item of value.slice(0, 5000)) out.push(deepCloneSafe(item, depth + 1, seen));
      return out;
    }
    const out = {}; seen.set(value, out);
    for (const [key, item] of Object.entries(value).slice(0, 500)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      const cloned = deepCloneSafe(item, depth + 1, seen);
      if (cloned !== undefined) out[key] = cloned;
    }
    return out;
  }
  // Ordered rules: the last matching rule wins, so broad rules go first and
  // narrow exceptions after them. Secret-looking resources are hard-denied
  // for file/shell actions unless the winning rule is an explicit allow
  // naming that exact resource.
  const normalizedRuleCache = new WeakMap();
  function cleanRulesCached(rules) {
    if (!Array.isArray(rules)) return [];
    const cached = normalizedRuleCache.get(rules);
    if (cached && cached.snapshot.length === rules.length &&
        cached.snapshot.every((snap, i) => {
          const rule = rules[i];
          return rule && typeof rule === "object" &&
            (rule.action ?? rule.permission) === snap[0] &&
            (rule.resource ?? rule.pattern ?? rule.path) === snap[1] &&
            (rule.effect ?? rule.decision) === snap[2] && Boolean(rule.exact) === snap[3];
        })) return cached.entries;
    const normalized = normalizePermissionRules(rules, 2000);
    const entries = normalized.map((rule) => {
      const pattern = rule.resource;
      const dirGlob = pattern.endsWith("/**") && !pattern.slice(0, -3).includes("*") && !pattern.slice(0, -3).includes("?");
      return {
        rule,
        kind: rule.exact ? "literal" : pattern === "*" ? "star" : dirGlob ? "dir" : !pattern.includes("*") && !pattern.includes("?") ? "literal" : "glob",
        resourceLower: pattern.toLowerCase(),
        dirLower: dirGlob ? pattern.slice(0, -3).toLowerCase() : "",
        prefixLower: dirGlob ? pattern.slice(0, -2).toLowerCase() : ""
      };
    });
    const snapshot = rules.map((rule) => rule && typeof rule === "object"
      ? [rule.action ?? rule.permission, rule.resource ?? rule.pattern ?? rule.path, rule.effect ?? rule.decision, Boolean(rule.exact)]
      : [undefined, undefined, undefined]);
    normalizedRuleCache.set(rules, { entries, snapshot });
    return entries;
  }
  function evaluatePermission(rules, action, resource, fallback = "ask") {
    const clean = cleanRulesCached(rules);
    const act = String(action ?? "").slice(0, 64).toLowerCase();
    const res = String(resource ?? "*").slice(0, 1024) || "*";
    let decision = null;
    const resLower = res.toLowerCase();
    for (const entry of clean) {
      const rule = entry.rule;
      if (rule.action !== act && rule.action !== "*" && !globMatch(rule.action, act)) continue;
      const matched = entry.kind === "star" ? true
        : entry.kind === "literal" ? entry.resourceLower === resLower
        : entry.kind === "dir" ? resLower === entry.dirLower || resLower.startsWith(entry.prefixLower)
        : globMatch(rule.resource, res);
      if (matched) decision = rule;
    }
    const secret = isSecretResource(res);
    if (secret && !(decision && decision.effect === "allow" && decision.resource === res)) {
      return { effect: "deny", reason: "Secret-looking resource is protected by default.", rule: decision, secret: true };
    }
    if (decision) return { effect: decision.effect, reason: `Matched rule ${decision.action} ${decision.resource}.`, rule: decision, secret };
    return { effect: PERMISSION_EFFECTS.includes(fallback) ? fallback : "ask", reason: "No rule matched; using the default.", rule: null, secret };
  }
  class ApprovalLedger {
    constructor() { this.saved = []; this.once = new Set(); }
    key(action, resource) { return `${String(action ?? "").slice(0, 64)}\n${String(resource ?? "").slice(0, 1024)}`; }
    approveOnce(action, resource) {
      this.once.add(this.key(action, resource));
      while (this.once.size > 500) this.once.delete(this.once.values().next().value);
    }
    hasOnce(action, resource) { return this.once.has(this.key(action, resource)); }
    consumeOnce(action, resource) { return this.once.delete(this.key(action, resource)); }
    approveAlways(action, resourcePattern) {
      // Saved approvals are exact literals, never globs: a resource that
      // happens to contain * or ? must match only itself.
      if (String(resourcePattern ?? "").trim() === "*" || String(action ?? "").trim() === "*") return null;
      const rule = normalizePermissionRule({ action, resource: resourcePattern, effect: "allow", exact: true });
      if (rule && !this.saved.some((r) => r.action === rule.action && r.resource === rule.resource)) {
        this.saved.push(rule);
        if (this.saved.length > 500) this.saved.splice(0, this.saved.length - 500);
      }
      return rule;
    }
    revoke(action, resourcePattern) {
      this.saved = this.saved.filter((r) => !(r.action === action && r.resource === resourcePattern));
      this.once.delete(this.key(action, resourcePattern));
    }
    clear() { this.saved = []; this.once.clear(); }
    savedRules() { return this.saved.map((rule) => ({ ...rule })); }
    hasSavedExact(action, resource) {
      return this.saved.some((rule) => rule.effect === "allow" && rule.exact === true &&
        rule.action === String(action ?? "") && rule.resource === String(resource ?? ""));
    }
    decide(rules, action, resource, fallback = "ask") {
      const base = evaluatePermission(rules, action, resource, fallback);
      if (base.effect === "deny") {
        // A saved exact-path allow is the one explicit exception to the
        // secret hard-deny; it never overrides a deny rule.
        if (base.secret && !(base.rule && base.rule.effect === "deny")) {
          if (this.hasSavedExact(action, resource)) {
            return { effect: "allow", reason: "Saved exact-path approval for this session.", rule: null, secret: true };
          }
        }
        return base;
      }
      if (base.effect !== "ask") return base;
      if (this.consumeOnce(action, resource)) {
        return { effect: "allow", reason: "One-time approval consumed.", rule: null, secret: base.secret };
      }
      if (this.hasSavedExact(action, resource)) {
        return { effect: "allow", reason: "Saved approval for this session.", rule: null, secret: base.secret };
      }
      return base;
    }
  }
  function stableStringify(value, depth = 0) {
    if (depth > 6) return '"…"';
    if (value === null) return "null";
    if (typeof value === "bigint") return `"${value.toString()}n"`;
    if (typeof value !== "object") return JSON.stringify(value) ?? "null";
    if (Array.isArray(value)) return `[${value.slice(0, 100).map((v) => stableStringify(v, depth + 1)).join(",")}]`;
    const keys = Object.keys(value).sort().slice(0, 100);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k], depth + 1)}`).join(",")}}`;
  }
  class LoopGuard {
    constructor(threshold = 3, window = 12) {
      this.threshold = Math.max(2, Math.min(10, Math.floor(Number(threshold)) || 3));
      this.window = Math.max(this.threshold, Math.min(200, Math.floor(Number(window)) || 12));
      this.history = [];
    }
    record(name, args) {
      const signature = redactCodeSecrets(`${String(name ?? "").slice(0, 128)}\n${stableStringify(args).slice(0, 4096)}`);
      this.history.push(signature);
      if (this.history.length > this.window) this.history.splice(0, this.history.length - this.window);
      const repeats = this.history.filter((s) => s === signature).length;
      return { repeats, tripped: repeats >= this.threshold, signature };
    }
    reset() { this.history = []; }
  }
  function normalizeFsPath(value) {
    let p = String(value ?? "").trim().replace(/\\/g, "/");
    if (!p || p.includes("\0")) return "";
    let prefix = "";
    const drive = /^([A-Za-z]:)(\/|$)/.exec(p);
    if (drive) { prefix = `${drive[1]}/`; p = p.slice(drive[0].length); }
    else if (p.startsWith("//")) { prefix = "//"; p = p.replace(/^\/+/, ""); }
    else if (p.startsWith("/")) { prefix = "/"; p = p.replace(/^\/+/, ""); }
    const parts = [];
    for (const part of p.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (parts.length && parts[parts.length - 1] !== "..") parts.pop();
        else if (!prefix) parts.push("..");
      } else parts.push(part);
    }
    const joined = parts.join("/");
    if (prefix === "//") return joined ? `//${joined}` : "//";
    if (prefix) return joined ? `${prefix}${joined}` : prefix;
    return joined || ".";
  }
  function isInsideRoots(resource, roots) {
    const res = normalizeFsPath(resource);
    if (!res || res === ".") return false;
    return normalizeWorkspaceRoots(roots, 200).some((root) => {
      const r = normalizeFsPath(root);
      if (!r || r === ".") return false;
      const windowsPath = /^[A-Za-z]:\//.test(res) || /^[A-Za-z]:\//.test(r);
      const a = windowsPath ? res.toLowerCase() : res;
      const b = windowsPath ? r.toLowerCase() : r;
      if (b === "/") return a.startsWith("/");
      return a === b || a.startsWith(b.endsWith("/") ? b : `${b}/`);
    });
  }
  function externalDirectoryDecision(resource, roots, rules) {
    const normalized = normalizeFsPath(resource) || String(resource ?? "").slice(0, 1024);
    if (isInsideRoots(normalized, roots)) return { external: false, effect: "allow", reason: "Inside the active workspace.", boundary: null, secret: isSecretResource(normalized) };
    const parent = normalized.includes("/") ? normalized.slice(0, normalized.lastIndexOf("/")) : "";
    const boundary = `${parent || (normalized.startsWith("/") ? "" : ".")}/*`;
    if (isSecretResource(normalized)) {
      const exact = evaluatePermission(rules, "external_directory", normalized, "ask");
      if (exact.effect !== "allow") {
        return { external: true, boundary, effect: "deny", reason: "Secret-looking resource outside the workspace is protected by default.", rule: exact.rule, secret: true };
      }
      return { external: true, boundary, effect: "allow", reason: "Exact-path allow rule for this external resource.", rule: exact.rule, secret: true };
    }
    const decision = evaluatePermission(rules, "external_directory", boundary, "ask");
    // A rule naming the exact external path also counts, not only the
    // parent-directory boundary pattern.
    if (decision.effect === "ask" && !decision.rule) {
      const exact = evaluatePermission(rules, "external_directory", normalized, "ask");
      if (exact.rule) return { external: true, boundary, ...exact };
    }
    return { external: true, boundary, ...decision };
  }
  function messageTokens(message) {
    /* Single canonical estimator: footer, run estimate, compaction banner
       and planner must never disagree (the 1,520 vs 1,560 bug). */
    if (!message || typeof message !== "object") return 0;
    return estimateMessageTokens(message);
  }
  // Plan a compaction: keep a recent tail within keepTokens, summarise the
  // rest, and prune bulky old tool outputs first. Pure planning; the caller
  // runs the summary request and swaps the checkpoint in atomically.
  // The plan projects the post-compaction size (checkpoint + summary budget
  // + tail) against the 40%-of-limit target and reports the saving share,
  // so callers can refuse low-saving compactions instead of thrashing.
  function planCompaction(messages, options = {}) {
    const opts = options && typeof options === "object" ? options : {};
    const list = Array.isArray(messages) ? messages : [];
    const contextLimit = Math.max(1000, Math.min(10000000, Number(opts.contextLimit) || 128000));
    const effectiveBudget = Math.max(1, Math.min(contextLimit,
      Math.round(Number(opts.effectiveBudget)) || Math.floor(contextLimit * 0.8)));
    const rawThreshold = Number(opts.thresholdTokens);
    const threshold = Number.isFinite(rawThreshold) && rawThreshold > 0
      ? Math.round(rawThreshold)
      : Math.floor(effectiveBudget * COMPACTION_POLICY.autoPercent / 100);
    const rawHard = Number(opts.hardThresholdTokens);
    const hardThreshold = Number.isFinite(rawHard) && rawHard > 0
      ? Math.round(rawHard)
      : Math.floor(effectiveBudget * COMPACTION_POLICY.hardPercent / 100);
    const rawTarget = Number(opts.targetTokens);
    const targetTokens = Math.max(1, Math.min(
      Number.isFinite(rawTarget) && rawTarget > 0 ? Math.round(rawTarget)
        : Math.round(contextLimit * COMPACTION_POLICY.targetPercent / 100),
      Math.floor(threshold * 0.85) || 1));
    const rawKeep = Number(opts.keepTokens);
    const keepTokens = Math.max(0, Math.min(targetTokens,
      Number.isFinite(rawKeep) ? rawKeep : Math.min(15000, Math.floor(targetTokens * 0.5))));
    const sizes = list.map(messageTokens);
    const total = sizes.reduce((a, b) => a + b, 0);
    let tailTokens = 0;
    let tailStart = list.length;
    for (let i = list.length - 1; i >= 0; i--) {
      if (tailTokens + sizes[i] > keepTokens && tailStart < list.length) break;
      tailTokens += sizes[i];
      tailStart = i;
      if (tailTokens >= keepTokens) break;
    }
    const head = list.slice(0, tailStart);
    const pruneCandidates = head
      .map((m, i) => ({ index: i, id: (m && m.id) ?? null, tokens: sizes[i], role: (m && m.role) ?? "" }))
      .filter((x) => x.role === "tool" && x.tokens > 500)
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 1000);
    /* Summary budget is whatever the target leaves after the tail and the
       checkpoint wrapper (~40 tokens), never a fixed half-window. */
    const checkpointTokens = 40;
    const summaryBudgetTokens = head.length
      ? Math.max(0, targetTokens - tailTokens - checkpointTokens) : 0;
    const projectedTokens = head.length
      ? tailTokens + checkpointTokens + summaryBudgetTokens : total;
    const savingsShare = total > 0 && head.length
      ? Math.max(0, (total - projectedTokens) / total) : 0;
    return {
      needed: total >= threshold && head.length > 0 &&
        (savingsShare >= COMPACTION_POLICY.minSavingsShare || total >= hardThreshold),
      totalTokens: total,
      threshold,
      hardThreshold,
      effectiveBudget,
      targetTokens,
      contextLimit,
      keepTokens,
      tailStart,
      tailTokens,
      summariseCount: head.length,
      summaryBudgetTokens,
      projectedTokens,
      projectedPercent: projectedTokens / contextLimit * 100,
      savingsShare,
      pruneCandidates,
      pruneSavings: pruneCandidates.reduce((a, x) => a + x.tokens, 0),
      idempotencyKey: `compact:${list.length}:${total}:${tailStart}`
    };
  }
  class CompactionGate {
    constructor() { this.pending = null; this.overflowRetries = 0; }
    request(plan) {
      if (this.pending) return { merged: true, key: this.pending.idempotencyKey ?? null };
      this.pending = plan && typeof plan === "object" ? plan : null;
      return { merged: false, key: (plan && plan.idempotencyKey) ?? null };
    }
    complete() { const done = this.pending; this.pending = null; return done; }
    // A provider "too long" rejection earns exactly one compact-and-retry.
    overflowDecision() {
      if (this.overflowRetries >= 1) return { retry: false, reason: "Already compacted and retried once." };
      this.overflowRetries++;
      return { retry: true, reason: "Compact, then retry the request once." };
    }
    resetOverflow() { this.overflowRetries = 0; }
  }
  function applyCompaction(input, options = {}, maybePlan) {
    const opts = typeof options === "string" ? { summary: options, plan: maybePlan }
      : options && typeof options === "object" ? options : {};
    const isConversation = Boolean(input && typeof input === "object" && !Array.isArray(input));
    const messages = Array.isArray(input) ? input
      : isConversation && Array.isArray(input.messages) ? input.messages : null;
    if (!messages) return null;
    const plan = opts.plan && typeof opts.plan === "object" && Number.isFinite(Number(opts.plan.tailStart))
      ? opts.plan : planCompaction(messages, opts);
    const tailStart = Math.max(0, Math.min(messages.length, Math.floor(Number(plan.tailStart)) || 0));
    const now = num(opts.now, Date.now(), 0, 4102444800000);
    if (tailStart === 0) {
      if (isConversation) return { ...deepCloneSafe(input), messages: deepCloneSafe(messages) };
      return { messages: deepCloneSafe(messages), compaction: null, prunedToolOutputs: 0 };
    }
    const head = messages.slice(0, tailStart);
    let prunedToolOutputs = head.filter((m) => m && m.role === "tool").length;
    const tail = messages.slice(tailStart).map((message) => {
      const copy = deepCloneSafe(message);
      if (copy && copy.role === "tool" && typeof copy.content === "string" && copy.content.length > 4000) {
        copy.content = truncateToolOutput(copy.content, { maxLines: 100, maxBytes: 4096 }).text;
        prunedToolOutputs++;
      }
      return copy;
    });
    const summaryText = redactCodeSecrets(str(opts.summary, 50000)).trim() || "No summary text was provided.";
    const checkpoint = {
      id: typeof opts.checkpointId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(opts.checkpointId) ? opts.checkpointId : id("message"),
      role: "system",
      content: `[Context summary checkpoint — ${head.length} earlier message(s) were summarised; this summary is not the original text.]\n\n${summaryText}`,
      createdAt: now,
      status: "complete",
      attachments: [],
      compaction: { label: "summary-checkpoint", summarisedCount: head.length, idempotencyKey: str(plan.idempotencyKey, 200) }
    };
    const compaction = normalizeCompactionMeta({
      compactedAt: now, summarisedCount: head.length, prunedToolOutputs,
      tailCount: tail.length, summaryMessageId: checkpoint.id, idempotencyKey: plan.idempotencyKey
    });
    const nextMessages = [checkpoint, ...tail];
    if (!isConversation) return { messages: nextMessages, compaction, prunedToolOutputs };
    const tailBoundary = tail.length && Number.isFinite(Number(tail[0] && tail[0].createdAt)) ? Number(tail[0].createdAt) : null;
    const keptToolOutputs = normalizeToolOutputs(input.toolOutputs)
      .filter((entry) => tailBoundary !== null && entry.createdAt >= tailBoundary);
    prunedToolOutputs += normalizeToolOutputs(input.toolOutputs).length - keptToolOutputs.length;
    compaction.prunedToolOutputs = prunedToolOutputs;
    const rest = deepCloneSafe({ ...input, messages: undefined, toolOutputs: undefined });
    return { ...rest, messages: nextMessages, toolOutputs: keptToolOutputs, compaction, updatedAt: now };
  }
  function forkConversation(conversation, atMessageId, newId, now = Date.now()) {
    if (!conversation || typeof conversation !== "object" || Array.isArray(conversation)) return null;
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    const index = atMessageId ? messages.findIndex((m) => m && m.id === atMessageId) : messages.length - 1;
    if (index < 0) return null;
    const at = num(now, Date.now(), 0, 4102444800000);
    const title = str(conversation.title, 180, "Conversation") || "Conversation";
    return {
      id: typeof newId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(newId) ? newId : id("conversation"),
      title: title.endsWith("(branch)") ? title : `${title} (branch)`.slice(0, 200),
      agentId: str(conversation.agentId, 100),
      folderId: str(conversation.folderId, 100),
      parentId: str(conversation.id, 100),
      forkedAtMessageId: str(messages[index] && messages[index].id, 100),
      pinned: false,
      archived: false,
      archivedAt: 0,
      compaction: normalizeCompactionMeta(deepCloneSafe(conversation.compaction)),
      toolOutputs: normalizeToolOutputs(deepCloneSafe(conversation.toolOutputs)),
      createdAt: at,
      updatedAt: at,
      messages: deepCloneSafe(messages.slice(0, index + 1))
    };
  }
  // Staged revert: undo prepares a rollback (conversation boundary plus
  // affected file paths) without destroying anything; redo cancels it;
  // submitting a new prompt commits it.
  class StagedRevert {
    constructor(conversation, atMessageId, fileChanges = []) {
      const messages = conversation && Array.isArray(conversation.messages) ? conversation.messages : [];
      this.index = messages.findIndex((m) => m && m.id === atMessageId);
      this.conversationId = conversation && typeof conversation.id === "string" ? conversation.id : null;
      this.removedMessages = this.index >= 0 ? deepCloneSafe(messages.slice(this.index)) : [];
      const firstUser = this.removedMessages.find((m) => m && m.role === "user");
      this.prompt = firstUser && typeof firstUser.content === "string" ? firstUser.content : "";
      const boundary = this.removedMessages.length && Number.isFinite(Number(this.removedMessages[0].createdAt))
        ? Number(this.removedMessages[0].createdAt) : Infinity;
      this.filePaths = [...new Set((Array.isArray(fileChanges) ? fileChanges : [])
        .filter((c) => c && Number(c.at) >= boundary && typeof c.path === "string" && !c.path.includes("\0"))
        .map((c) => c.path.slice(0, 1024)))].slice(0, 1000);
      this.state = this.index >= 0 ? "staged" : "invalid";
    }
    cancel() { if (this.state === "staged") this.state = "cancelled"; return this.state; }
    commit() {
      if (this.state !== "staged") return null;
      this.state = "committed";
      return { conversationId: this.conversationId, keepMessages: this.index, filePaths: [...this.filePaths] };
    }
  }
  // Child agents: fresh context, depth-capped, and a parent deny can never
  // be widened by the child. Reports queue back to the parent as they arrive.
  function planChildAgent(parent, specInput = {}) {
    const spec = specInput && typeof specInput === "object" && !Array.isArray(specInput) ? specInput : {};
    const parentObj = parent && typeof parent === "object" ? parent : {};
    const depth = Math.max(0, Math.floor(Number(parentObj.depth)) || 0);
    const rawMax = Number(spec.maxDepth ?? parentObj.maxDepth ?? parentObj.childAgentMaxDepth);
    const maxDepth = Math.max(1, Math.min(4, Number.isFinite(rawMax) && rawMax > 0 ? Math.floor(rawMax) : 1));
    if (depth >= maxDepth) return { ok: false, reason: `Child-agent depth limit (${maxDepth}) reached.` };
    const parentRestrictions = normalizePermissionRules(parentObj.rules ?? parentObj.permissionRules, 1000)
      .filter((r) => r.effect !== "allow");
    const childRules = normalizePermissionRules(spec.rules ?? spec.permissionRules, 1000);
    const rules = normalizePermissionRules([...childRules, ...parentRestrictions], 2000);
    const modeRank = { plan: 0, ask: 1, auto: 2, full: 3 };
    const parentMode = modeRank[parentObj.permissionMode] !== undefined ? parentObj.permissionMode : null;
    const childMode = modeRank[spec.permissionMode] !== undefined ? spec.permissionMode : parentMode;
    const permissionMode = parentMode && childMode
      ? (modeRank[parentMode] <= modeRank[childMode] ? parentMode : childMode)
      : childMode || "ask";
    return {
      ok: true,
      child: {
        agentId: str(spec.agentId, 128),
        description: str(spec.description, 300),
        prompt: str(spec.prompt, 100000),
        depth: depth + 1,
        maxDepth,
        background: spec.background !== false,
        permissionMode,
        // Parent restrictions are appended last, so last-match-wins keeps them final.
        rules,
        permissionRules: rules.map((rule) => ({ ...rule }))
      }
    };
  }
  class ChildReportQueue {
    constructor(cap = 100) {
      this.cap = Math.max(1, Math.min(1000, Math.floor(Number(cap)) || 100));
      this.items = [];
    }
    push(report) {
      const base = report && typeof report === "object" && !Array.isArray(report)
        ? deepCloneSafe(report) : { message: String(report ?? "").slice(0, 20000) };
      for (const key of ["message", "text", "summary"]) {
        if (typeof base[key] === "string") base[key] = redactCodeSecrets(base[key].slice(0, 40000)).slice(0, 20000);
      }
      this.items.push({ at: Date.now(), ...base });
      if (this.items.length > this.cap) this.items.splice(0, this.items.length - this.cap);
      return this.items.length;
    }
    drain() { const out = this.items; this.items = []; return out; }
    get size() { return this.items.length; }
  }
  function isPlainObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
  function cloneConfigValue(value, depth = 0) {
    if (value === null || typeof value !== "object") return typeof value === "function" ? undefined : value;
    if (depth > 20) return undefined;
    if (Array.isArray(value)) return value.slice(0, 5000).map((item) => cloneConfigValue(item, depth + 1));
    const out = {};
    for (const [key, item] of Object.entries(value).slice(0, 500)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      const cloned = cloneConfigValue(item, depth + 1);
      if (cloned !== undefined) out[key] = cloned;
    }
    return out;
  }
  // Layered config: later layers override earlier ones; plain objects merge
  // deeply; arrays replace, except listed append keys (permission rules).
  function mergeConfigLayers(layers, appendKeys = ["permissions", "permissionRules"]) {
    const appends = new Set(Array.isArray(appendKeys) ? appendKeys.map(String) : []);
    const merge = (base, next) => {
      if (!isPlainObject(next)) return cloneConfigValue(next);
      const out = isPlainObject(base) ? { ...base } : {};
      for (const [key, value] of Object.entries(next).slice(0, 500)) {
        if (key === "__proto__" || key === "constructor" || key === "prototype" || value === undefined) continue;
        if (appends.has(key) && Array.isArray(value)) {
          out[key] = [...(Array.isArray(out[key]) ? out[key] : []), ...cloneConfigValue(value)];
        } else if (isPlainObject(value)) out[key] = merge(out[key], value);
        else out[key] = cloneConfigValue(value);
      }
      return out;
    };
    return (Array.isArray(layers) ? layers : []).slice(0, 20)
      .reduce((acc, layer) => merge(acc, isPlainObject(layer) ? layer : {}), {});
  }
  function configLayerOf(layer) {
    if (!isPlainObject(layer)) return {};
    const { config, ...rest } = layer;
    const merged = { ...rest, ...(isPlainObject(config) ? config : {}) };
    const permissions = [
      ...(Array.isArray(merged.permissions) ? merged.permissions : []),
      ...(Array.isArray(merged.permissionRules) ? merged.permissionRules : [])
    ];
    delete merged.permissionRules;
    if (permissions.length || "permissions" in merged) merged.permissions = permissions;
    return merged;
  }
  // Resolve global settings + agent rules + project config + session
  // overrides. Permission rules and workspace roots append across layers;
  // scalar session overrides win. Accepts either positional layers or one
  // { settings, agent, project, session } object.
  function resolveLayeredConfig(globalSettings, projectConfig, sessionOverrides) {
    let layers;
    if (isPlainObject(globalSettings) && projectConfig === undefined && sessionOverrides === undefined &&
        ("settings" in globalSettings || "global" in globalSettings || "project" in globalSettings ||
         "session" in globalSettings || "overrides" in globalSettings || "agent" in globalSettings)) {
      layers = [
        globalSettings.settings ?? globalSettings.global,
        isPlainObject(globalSettings.agent)
          ? { permissions: globalSettings.agent.permissionRules ?? globalSettings.agent.permissions } : null,
        globalSettings.project,
        globalSettings.session ?? globalSettings.overrides
      ];
    } else {
      layers = [globalSettings, projectConfig, sessionOverrides];
    }
    const merged = mergeConfigLayers(layers.map(configLayerOf), ["permissions", "workspaceRoots"]);
    const permissions = normalizePermissionRules(merged.permissions, 2000);
    const rawDepth = Number(merged.childAgentMaxDepth);
    return {
      ...merged,
      permissions,
      permissionRules: permissions.map((rule) => ({ ...rule })),
      workspaceRoots: normalizeWorkspaceRoots(merged.workspaceRoots, 200),
      childAgentMaxDepth: Math.max(1, Math.min(4, Number.isFinite(rawDepth) && rawDepth > 0 ? Math.floor(rawDepth) : 1))
    };
  }
  function parseCommandArgs(input) {
    const text = String(input ?? "").slice(0, 100000);
    const args = [];
    let current = ""; let quote = ""; let started = false;
    for (let i = 0; i < text.length && args.length < 64; i++) {
      const c = text[i];
      if (quote) {
        if (c === "\\" && i + 1 < text.length && (text[i + 1] === quote || text[i + 1] === "\\")) {
          current += text[i + 1]; i++;
        } else if (c === quote) quote = "";
        else current += c;
        started = true;
      } else if (c === '"' || c === "'") { quote = c; started = true; }
      else if (/\s/.test(c)) {
        if (started) { args.push(current.slice(0, 10000)); current = ""; started = false; }
      } else { current += c; started = true; }
    }
    if (started && args.length < 64) args.push(current.slice(0, 10000));
    return args;
  }
  // Expand a reusable command template. $ARGUMENTS is the raw remainder,
  // $1..$n are parsed positions, and the highest position consumes the
  // rest. Expansion is plain text only: argument text is inserted literally
  // (never through a shell, and $-patterns in arguments stay literal).
  function expandCommandTemplate(template, rawArgs = "") {
    const text = String(template ?? "").slice(0, 50000);
    const raw = String(rawArgs ?? "").slice(0, 10000);
    const args = parseCommandArgs(raw);
    const literalDollar = "\u0001";
    const protectedText = text.replace(/\$\$/g, literalDollar);
    const positions = [...protectedText.matchAll(/\$(\d{1,2})\b/g)].map((m) => Number(m[1]));
    const highest = positions.length ? Math.max(...positions) : 0;
    let out = protectedText.replace(/\$ARGUMENTS\b/g, () => raw);
    out = out.replace(/\$(\d{1,2})\b/g, (_match, n) => {
      const i = Number(n);
      if (i === highest && highest > 0) return args.slice(i - 1).join(" ");
      return args[i - 1] ?? "";
    });
    if (!/\$ARGUMENTS\b/.test(protectedText) && highest === 0 && raw.trim()) out = `${out}\n\n${raw.trim()}`;
    return out.split(literalDollar).join("$");
  }
  function utf8ByteLength(text) {
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) { bytes += 4; i++; }
      else bytes += 3;
    }
    return bytes;
  }
  function sliceByBytes(text, maxBytes, fromEnd = false) {
    if (maxBytes <= 0) return "";
    const chars = [...text];
    const picked = [];
    let bytes = 0;
    const sequence = fromEnd ? chars.reverse() : chars;
    for (const ch of sequence) {
      const code = ch.codePointAt(0);
      const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (bytes + size > maxBytes) break;
      bytes += size; picked.push(ch);
    }
    return (fromEnd ? picked.reverse() : picked).join("");
  }
  function truncateToolOutput(text, options = {}) {
    const opts = options && typeof options === "object" ? options : {};
    /* Requested caps are honored as given (the old minimums silently
       raised maxLines 5 -> 10 and maxBytes 100 -> 1024, and the omitted
       marker line pushed output to maxLines + 1). Only invalid or
       non-positive values fall back to defaults; upper bounds remain as
       safety limits and are reported back in the result. */
    const requestedLines = Math.floor(Number(opts.maxLines));
    const requestedBytes = Math.floor(Number(opts.maxBytes));
    const maxLines = Number.isFinite(requestedLines) && requestedLines > 0
      ? Math.min(10000, requestedLines) : 400;
    const maxBytes = Number.isFinite(requestedBytes) && requestedBytes > 0
      ? Math.min(1048576, requestedBytes) : 65536;
    const rawText = String(text ?? "");
    const originalBytes = utf8ByteLength(rawText);
    let originalLines = rawText ? 1 : 0;
    for (let i = 0; i < rawText.length; i++) if (rawText.charCodeAt(i) === 10) originalLines++;
    if (rawText.endsWith("\n")) originalLines--;
    let boundedRaw = rawText;
    let truncated = false;
    const redactLimit = Math.max(262144, maxBytes * 2);
    if (rawText.length > redactLimit) {
      /* Head and tail: test failures and summaries usually live at the
         end, so a head-only cap loses exactly what matters. */
      boundedRaw = `${rawText.slice(0, Math.floor(redactLimit * 0.65))}\n\u2026 [output truncated] \u2026\n${rawText.slice(-Math.floor(redactLimit * 0.35))}`;
      truncated = true;
    }
    let s = redactCodeSecrets(boundedRaw);
    const redacted = s !== boundedRaw;
    const capBytes = (value) => {
      if (utf8ByteLength(value) <= maxBytes) return value;
      truncated = true;
      const marker = "\n\u2026 [output truncated] \u2026\n";
      if (maxBytes <= utf8ByteLength(marker)) return sliceByBytes(value, maxBytes);
      const budget = maxBytes - utf8ByteLength(marker);
      const head = sliceByBytes(value, Math.floor(budget * 0.65));
      const tail = sliceByBytes(value, budget - utf8ByteLength(head), true);
      return `${head}${marker}${tail}`;
    };
    const capLines = (value) => {
      const lines = value.split("\n");
      if (lines.length <= maxLines) return value;
      truncated = true;
      if (maxLines === 1) return `\u2026 [${lines.length} lines omitted] \u2026`;
      const keep = maxLines - 1;
      const keepHead = Math.ceil(keep * 0.7);
      const keepTail = Math.max(0, keep - keepHead);
      return [...lines.slice(0, keepHead),
        `\u2026 [${lines.length - keep} lines omitted] \u2026`,
        ...(keepTail ? lines.slice(-keepTail) : [])].join("\n");
    };
    s = capLines(capBytes(s));
    s = capBytes(s);
    s = capLines(s);
    if (utf8ByteLength(s) > maxBytes) s = sliceByBytes(s, maxBytes);
    return {
      text: s, truncated, redacted, lines: originalLines,
      outputLines: s ? s.split("\n").length - (s.endsWith("\n") ? 1 : 0) : 0,
      originalBytes, bytes: utf8ByteLength(s), maxLines, maxBytes
    };
  }
  function summariseDiagnostics(diagnostics, cap = 50) {
    const list = Array.isArray(diagnostics) ? diagnostics : [];
    const fileCap = Math.max(0, Math.min(500, Math.floor(Number(cap)) || 0)) || 50;
    const counts = { error: 0, warning: 0, info: 0, hint: 0 };
    const byFile = new Map();
    for (const d of list.slice(0, 5000)) {
      const severity = d && ["error", "warning", "info", "hint"].includes(d.severity) ? d.severity : "info";
      counts[severity]++;
      const file = String((d && d.file) ?? "unknown").slice(0, 512) || "unknown";
      if (!byFile.has(file)) byFile.set(file, []);
      if (byFile.get(file).length < 10) {
        byFile.get(file).push({
          severity,
          line: Number(d && d.line) || null,
          message: redactCodeSecrets(String((d && d.message) ?? "").slice(0, 5000)).slice(0, 500)
        });
      }
    }
    return {
      counts,
      total: list.length,
      processed: Math.min(list.length, 5000),
      truncated: list.length > 5000,
      files: [...byFile.entries()].slice(0, fileCap).map(([file, items]) => ({ file, items })),
      clean: counts.error === 0 && counts.warning === 0
    };
  }
  const READ_ONLY_BUILTIN_TOOLS = new Set(["calculator", "current_datetime", "date_time", "text_transform", "search_memory", "search_knowledge", "code_list_files", "code_read_file", "code_search", "code_problems"]);
  // Secret scanning must never silently truncate: anything beyond this
  // cap is flagged oversized and fails closed (ask), so padding a call
  // past the scan window cannot hide a secret path or value (N1/N2).
  const SECRET_SCAN_CAP = 262144;
  function toolCallParts(call) {
    const source = call && typeof call === "object" ? call : {};
    const fn = source.function && typeof source.function === "object" ? source.function : {};
    const name = str(source.name ?? source.tool ?? fn.name, 128).trim();
    let args = null;
    let argsTruncated = false;
    for (const candidate of [source.arguments, source.input, source.args, source.parameters, fn.arguments]) {
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) { args = candidate; break; }
      if (typeof candidate === "string" && candidate.trim()) {
        if (candidate.length > SECRET_SCAN_CAP) { argsTruncated = true; continue; }
        try { const parsed = JSON.parse(candidate); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed; } catch { /* keep raw text */ }
        if (args) break;
      }
    }
    if (!args) {
      const rawText = source.argumentsText ?? fn.argumentsText;
      if (typeof rawText === "string" && rawText.length > SECRET_SCAN_CAP) argsTruncated = true;
      const text = str(rawText, SECRET_SCAN_CAP).trim();
      if (text && !argsTruncated) {
        try { const parsed = JSON.parse(text); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed; } catch { /* keep raw text */ }
      }
    }
    const rawArgsText = source.argumentsText ?? fn.argumentsText ??
      (typeof source.arguments === "string" ? source.arguments : "");
    if (typeof rawArgsText === "string" && rawArgsText.length > SECRET_SCAN_CAP) argsTruncated = true;
    let argsText = str(rawArgsText, SECRET_SCAN_CAP);
    if (!argsText && args) {
      const serialized = stableStringify(args);
      if (serialized.length > SECRET_SCAN_CAP) argsTruncated = true;
      argsText = serialized.slice(0, SECRET_SCAN_CAP);
    }
    return { name, args: args || {}, argsText, argsTruncated };
  }
  function findArgString(args, keys) {
    const queue = [{ value: args, depth: 0 }];
    const seen = new Set();
    while (queue.length && seen.size < 500) {
      const { value, depth } = queue.shift();
      if (!value || typeof value !== "object" || seen.has(value)) continue;
      seen.add(value);
      for (const key of keys) {
        if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
      }
      if (depth < 2) {
        for (const item of Object.values(value).slice(0, 50)) {
          if (item && typeof item === "object" && queue.length < 500) queue.push({ value: item, depth: depth + 1 });
        }
      }
    }
    return "";
  }
  function extractSecretPaths(text) {
    const found = [];
    const raw = String(text ?? "");
    // Oversized input cannot be fully scanned: report a sentinel that no
    // exact allow can match, so the decision fails closed instead of
    // missing a secret path hidden past the old 20k window (N2).
    if (raw.length > SECRET_SCAN_CAP + 8192) found.push("[oversized-input]");
    let source = raw.slice(0, SECRET_SCAN_CAP + 8192);
    // Decode unicode escapes and shell quote/backslash obfuscation
    // (.e''nv, .e\\nv) before tokenizing.
    source = source.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    source = source.replace(/''|""/g, "").replace(/(?<=[A-Za-z0-9._-])['"\\]+(?=[A-Za-z0-9._-])/g, "");
    const secretNames = [".env", ".env.local", "id_rsa", "id_ed25519", "credentials", "credentials.json", ".npmrc", ".netrc", "auth.json", "kubeconfig", "secret.pem", "private.key"];
    for (const token of source.split(/[\s"'`;,|&<>(){}\[\]]+/)) {
      const cleaned = token.replace(/^[=:\-]+/, "").replace(/[.:]+$/, "");
      if (!cleaned || cleaned.length > 1024) continue;
      let hit = isSecretResource(cleaned);
      if (!hit && /[*?]/.test(cleaned) && cleaned !== "*") {
        const base = cleaned.split(/[\\/]/).pop() || "";
        if (base === "*" || base === "?") continue;
        hit = secretNames.some((name) => globMatch(base, name)) ||
          /(^|[\\/])\.env[*?]/i.test(cleaned) || /[*?][^\\/]*\.(pem|key)$/i.test(cleaned);
      }
      if (hit && !found.includes(cleaned)) found.push(cleaned);
      if (found.length >= 10) break;
    }
    return found;
  }
  function hasSecretLikeArgs(args, argsText) {
    const secretKey = /(api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|credential|authorization|cookie|secret|token)/i;
    // Bounded walk (N4): caps on visited nodes, queue length, entry count
    // and scanned characters. Exceeding any cap fails closed (treated as
    // secret-like) instead of silently skipping the rest (N1).
    const queue = [{ value: args, depth: 0 }]; const seen = new Set();
    let entries = 0; let scannedChars = 0;
    while (queue.length) {
      if (seen.size >= 2000 || queue.length > 2000) return true;
      const { value, depth } = queue.shift();
      if (!value || typeof value !== "object" || seen.has(value)) continue;
      seen.add(value);
      for (const [key, item] of Object.entries(value)) {
        if (++entries > 10000) return true;
        if (secretKey.test(key) && item !== "" && item !== null && item !== undefined && item !== false) return true;
        if (typeof item === "string") {
          scannedChars += item.length;
          if (scannedChars > SECRET_SCAN_CAP) return true;
          if (item.length >= 8 && redactCodeSecrets(item) !== item) return true;
        } else if (item && typeof item === "object") {
          if (depth >= 8) return true;
          queue.push({ value: item, depth: depth + 1 });
        }
      }
    }
    const text = String(argsText ?? "");
    if (text.length > SECRET_SCAN_CAP) return true;
    return redactCodeSecrets(text) !== text;
  }
  function digestStringify(value, seen = new Set(), depth = 0) {
    if (depth > 32) return '"[depth]"';
    if (value === null) return "null";
    if (typeof value === "bigint") return `"${value.toString()}n"`;
    if (typeof value !== "object") return JSON.stringify(value) ?? "null";
    if (seen.has(value)) return '"[cycle]"';
    seen.add(value);
    try {
      if (Array.isArray(value)) return `[${value.map((v)=>digestStringify(v,seen,depth+1)).join(",")}]`;
      const keys=Object.keys(value).sort();
      return `{${keys.map((k)=>`${JSON.stringify(k)}:${digestStringify(value[k],seen,depth+1)}`).join(",")}}`;
    } finally { seen.delete(value); }
  }
  function argsDigest(args) {
    // Binding digest over the full, stably ordered, redacted argument set
    // (no truncation, so a changed tail cannot collide). Secret-like calls
    // additionally get a one-time nonce in permissionDecisionForTool, so a
    // redacted secret value can never make two calls share an approval.
    const text = redactCodeSecrets(digestStringify(args));
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57, h3 = 0x9e3779b9, h4 = 0x85ebca6b;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
      h3 = Math.imul(h3 ^ ch, 2246822507); h4 = Math.imul(h4 ^ ch, 3266489909);
    }
    const mix=(a,b)=>Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909);
    return [mix(h1,h2),mix(h2,h3),mix(h3,h4),mix(h4,h1)]
      .map((h)=>(h>>>0).toString(16).padStart(8,"0")).join("");
  }
  let secretApprovalNonce = 0;
  function toolActionResource(call, isMcp = false) {
    const { name, args, argsText, argsTruncated } = toolCallParts(call);
    const lower = name.toLowerCase();
    const path = findArgString(args, ["path", "file", "filePath", "filepath", "filename", "fileName", "directory", "dir", "folder", "cwd"]);
    const command = findArgString(args, ["command", "cmd", "script", "shellCommand"]);
    const url = findArgString(args, ["url", "uri", "endpoint", "href"]);
    const query = findArgString(args, ["query", "search", "keyword", "pattern"]);
    const text = findArgString(args, ["text", "title", "expression", "content", "message", "prompt", "input"]);
    const hasContent = Boolean(findArgString(args, ["content", "body", "newText", "replacement", "data"]));
    const actions = [];
    const addAction = (action) => { if (!actions.includes(action)) actions.push(action); };
    if (/(^|[_-])(shell|exec|execute|terminal|bash|zsh|powershell|cmd|run[_-]?command|command)([_-]|$)/.test(lower) ||
        (command && /(^|[_-])(run|exec|execute|shell)([_-]|$)/.test(lower))) addAction("shell");
    if (/(^|[_-])(delete|remove|destroy|drop|truncate|unlink|rmdir)([_-]|$)/.test(lower)) addAction("edit");
    else if (/(^|[_-])(write|edit|create|update|save|move|rename|patch|apply|append|insert|upload)([_-]|$)/.test(lower) ||
        (path && hasContent)) addAction("edit");
    if (url || /(^|[_-])(fetch|http|https|request|download|web|browse|get[_-]?url)([_-]|$)/.test(lower)) addAction("network");
    if (/(^|[_-])(read|get|list|search|find|view|open|load|stat|exists|show|inspect|grep|glob)([_-]|$)/.test(lower) ||
        READ_ONLY_BUILTIN_TOOLS.has(lower) || (path && !actions.length) || (query && !actions.length)) addAction("read");
    if (isMcp) addAction("mcp");
    if (!actions.length) addAction(isMcp ? "mcp" : "tool");
    const action = actions[0];
    let resource = ""; let resourceKind = "name";
    const pick = (value, kind) => { if (value && !resource) { resource = value; resourceKind = kind; } };
    if (action === "shell") { pick(command, "command"); pick(path, "path"); }
    else if (action === "network") { pick(url, "url"); pick(path, "path"); }
    else { pick(path, "path"); pick(command, "command"); pick(url, "url"); }
    pick(query, "query"); pick(text, "text"); pick(name, "name");
    if (!resource) { resource = name || "*"; resourceKind = "name"; }
    resource = redactCodeSecrets(resource.slice(0, 8192)).slice(0, 1024);
    const controlAction = ["browser_control", "computer_control"].includes(lower) ? str(args.action, 80) : "";
    const controlSensitive = ["navigate", "inspect", "screenshot", "click", "type", "key", "close_tab", "open_external", "launch_app", "mouse_move", "mouse_click", "mouse_scroll", "clipboard_read", "clipboard_write", "file_read", "file_write", "file_open", "focus_agentforge", "windows", "file_list"].includes(controlAction);
    const envDump = /(^|[;&|]\s*|\b(?:sudo|command)\s+)(env|printenv|set|export\s+-p|declare\s+-x|compgen\s+-e)(\s|$|;|&|\|)/i.test(command || "");
    const secretArgs = envDump || argsTruncated || hasSecretLikeArgs(args, argsText);
    const destructiveShell = /(^|[;&|]\s*)(rm\s+(-[a-z]*[rf]|--recursive|--force)|rmdir\b|del\s+\/[sq]|format\s+[a-z]:|mkfs\b|dd\s+.*\bof=|shutdown\b|reboot\b|kill\s+-9|chmod\s+-R|chown\s+-R)/i.test(command || "");
    const highRisk = Boolean(isMcp) || controlSensitive || secretArgs || destructiveShell ||
      /delete|remove|destroy|drop|truncate|secret|password|token|private[_-]?key|publish|payment|transfer/i.test(`${name} ${argsText}`);
    return {
      action, actions, resource, resourceKind, name, argsDigest: argsDigest(args),
      readOnly: !isMcp && !secretArgs && !controlSensitive && READ_ONLY_BUILTIN_TOOLS.has(lower),
      highRisk, secretArgs,
      secretPaths: extractSecretPaths(`${resource} ${argsText}`)
    };
  }
  function permissionDecisionForTool(input = {}) {
    const opts = input && typeof input === "object" ? input : {};
    const mode = ["plan", "ask", "auto", "full"].includes(opts.mode) ? opts.mode : "ask";
    const isMcp = Boolean(opts.isMcp);
    const extracted = toolActionResource(opts.call, isMcp);
    const { action: ruleAction, actions, resource, resourceKind, name } = extracted;
    // Parent restrictions (deny and ask) are inherited; parent allows are not.
    const parentRestrictions = normalizePermissionRules(opts.parentRules, 1000).filter((r) => r.effect !== "allow");
    const combined = [...normalizePermissionRules(opts.rules, 1000), ...parentRestrictions];
    const mcpServer = str(opts.mcpServerId || opts.mcpServer || (opts.call && (opts.call.mcpServerId || opts.call.serverId)) || "", 128).replace(/[^A-Za-z0-9_.:-]/g, "-") || "unknown-server";
    const secretNonce = extracted.secretArgs ? `:secret-${++secretApprovalNonce}-${Math.random().toString(36).slice(2,10)}` : "";
    const mcpResource = `mcp:${mcpServer}:${name || resource}#${extracted.argsDigest}${secretNonce}`;
    const roots = normalizeWorkspaceRoots(opts.workspaceRoots, 200);
    const ledger = opts.ledger && typeof opts.ledger === "object" &&
      typeof opts.ledger.decide === "function" ? opts.ledger : null;
    // External boundary: a path resource, or an absolute path named inside
    // a shell command, outside every configured workspace root.
    let externalPath = "";
    if (resourceKind === "path" && !isInsideRoots(resource, roots)) externalPath = resource;
    if (!externalPath && resourceKind === "command") {
      for (const token of resource.split(/[\s"'`;,|&<>()]+/)) {
        const cleaned = token.replace(/^[=:\-]+/, "");
        if (/^(\/|[A-Za-z]:[\/\\]|~\/|\.\.\/)/.test(cleaned) && cleaned.length > 1 && !isInsideRoots(cleaned, roots)) {
          externalPath = cleaned; break;
        }
      }
    }
    const external = Boolean(externalPath);
    const approvalRequirements = () => {
      const requirements = actions.map((candidate) => ({
        action: candidate,
        resource: candidate === "mcp" ? mcpResource : resource
      }));
      if (external) requirements.push({ action: "external_directory", resource: externalPath || resource });
      return requirements;
    };
    const finish = (action, reason) => ({ action, reason, resource, ruleAction, external, name, resourceKind,
      approvals: approvalRequirements(),
      secret: Boolean(extracted.secretArgs || extracted.secretPaths.length), secretArgs: Boolean(extracted.secretArgs), highRisk: Boolean(extracted.highRisk) });
    if (mode === "plan") return finish("deny", "Plan mode is read-only; tools and side effects are disabled.");
    const evaluations = actions.map((candidate) => {
      const bound = candidate === "mcp" ? mcpResource : resource;
      const evaluated = evaluatePermission(combined, candidate, bound, "ask");
      // A rule naming the MCP tool still denies/asks, but an allow rule
      // only counts when it matches the server+args-bound resource.
      if (candidate === "mcp" && !(evaluated.rule && evaluated.effect === "allow")) {
        const byName = evaluatePermission(combined, candidate, name || resource, "ask");
        if (byName.rule && byName.effect !== "allow") return { candidate, resource: bound, ...byName };
      }
      return { candidate, resource: bound, ...evaluated };
    });
    const denyEval = evaluations.find((entry) => entry.effect === "deny" && entry.rule && entry.rule.effect === "deny");
    if (denyEval) return finish("deny", denyEval.reason);
    if (extracted.secretArgs && !(resourceKind === "path" && isSecretResource(resource))) {
      return finish("ask", "Secret-like tool arguments require explicit approval and are never auto-approved.");
    }
    const secretEval = evaluations.find((entry) => entry.effect === "deny" && entry.secret);
    const exactAllowRule = (secretPath) => combined.some((rule) =>
      rule.effect === "allow" && rule.resource === secretPath &&
      (rule.action === "*" || actions.includes(rule.action) || rule.action === "external_directory"));
    const ledgerExactAllow = (secretPath) => Boolean(ledger && typeof ledger.savedRules === "function" &&
      ledger.savedRules().some((rule) => rule.effect === "allow" && rule.exact === true && rule.resource === secretPath &&
        (actions.includes(rule.action) || rule.action === "external_directory")));
    if (secretEval && !exactAllowRule(resource) && !ledgerExactAllow(resource) &&
        !(extracted.secretPaths.length &&
          extracted.secretPaths.every((secretPath) => exactAllowRule(secretPath) || ledgerExactAllow(secretPath)))) {
      return finish("deny", secretEval.reason);
    }
    if (extracted.secretPaths.length && resourceKind !== "path") {
      const unapproved = extracted.secretPaths.filter((secretPath) =>
        !exactAllowRule(secretPath) && !ledgerExactAllow(secretPath));
      if (unapproved.length) {
        return finish("deny", "Secret-looking resource is protected by default.");
      }
    }
    if (extracted.secretArgs) {
      return finish("ask", "Secret-like tool arguments require explicit approval and are never auto-approved.");
    }
    // External-directory effect is combined most-restrictively with the
    // tool's own effect; Full Access never overrides an external ask/deny.
    let externalEffect = "allow"; let externalReason = ""; let externalBoundary = null;
    if (external) {
      const decision = externalDirectoryDecision(externalPath, roots, combined);
      externalEffect = decision.effect; externalReason = decision.reason; externalBoundary = decision.boundary;
      if (externalEffect === "deny") return finish("deny", externalReason);
      if (externalEffect === "ask" && ledger && typeof ledger.hasSavedExact === "function") {
        if (ledger.hasSavedExact("external_directory", externalPath)) externalEffect = "allow";
      }
    }
    const explicit = evaluations.filter((entry) => entry.rule);
    let effect; let reason;
    if (explicit.some((entry) => entry.effect === "ask")) {
      effect = "ask";
      reason = explicit.find((entry) => entry.effect === "ask").reason;
    } else if (evaluations.length && evaluations.every((entry) => entry.rule && entry.effect === "allow")) {
      effect = "allow";
      reason = evaluations[0].reason;
    } else if (mode === "auto" && actions.length === 1 && actions[0] === "read" && !isMcp && !extracted.highRisk) {
      effect = "allow";
      reason = "Read-only tool auto-approved in Auto / Safe mode.";
    } else if (mode === "full" && !extracted.highRisk && !isMcp) {
      effect = "allow";
      reason = "Ordinary action auto-approved in Full Access mode.";
    } else {
      effect = "ask";
      reason = extracted.highRisk
        ? "High-risk, destructive, secret, or external action requires confirmation."
        : "Approval required in Ask mode.";
    }
    if (effect === "ask" && externalEffect !== "ask" && ledger) {
      // Saved approvals first; a one-time approval is consumed only when it
      // actually turns this decision into an allow.
      if (typeof ledger.hasSavedExact === "function") {
        const allSaved = evaluations.every((entry) => ledger.hasSavedExact(entry.candidate, entry.resource));
        if (allSaved) { effect = "allow"; reason = "Saved approval for this session."; }
      }
      if (effect === "ask" && typeof ledger.consumeOnce === "function" && typeof ledger.hasOnce === "function" &&
          evaluations.every((entry) => ledger.hasOnce(entry.candidate, entry.resource))) {
        for (const entry of evaluations) ledger.consumeOnce(entry.candidate, entry.resource);
        effect = "allow"; reason = "One-time approval consumed.";
      }
    }
    if (externalEffect === "ask") {
      if (effect === "allow" && ledger && typeof ledger.consumeOnce === "function" &&
          (ledger.consumeOnce("external_directory", externalBoundary || externalPath) ||
           ledger.consumeOnce("external_directory", externalPath))) {
        return finish("allow", "One-time approval consumed for the external directory.");
      }
      return finish("ask", externalReason || "Path is outside the active workspace; approval required.");
    }
    return finish(effect, reason);
  }
  const PERMISSION_MODES = Object.freeze({
    plan: { id: "plan", label: "Plan", description: "Read-only planning. No tools or side effects." },
    ask: { id: "ask", label: "Ask", description: "Approve every tool, file, network, or external action." },
    auto: { id: "auto", label: "Auto / Safe", description: "Auto-approve read-only built-in tools; ask for everything else." },
    full: { id: "full", label: "Full Access", description: "Explicit opt-in. Auto-approve ordinary actions; still confirm destructive, secret, or external high-risk actions." }
  });
  function permissionModeFor(agent, settings) {
    if (agent && ["plan", "ask", "auto", "full"].includes(agent.permissionMode)) return agent.permissionMode;
    return settings && ["plan", "ask", "auto", "full"].includes(settings.permissionMode) ? settings.permissionMode : "ask";
  }
  function toolPermissionDecision(mode, call, isMcp = false) {
    const decision = permissionDecisionForTool({ mode, call, isMcp });
    return { action: decision.action, reason: decision.reason };
  }
  function aggregateUsage(events, now = Date.now()) {
    const clean = Array.isArray(events) ? events : [];
    const day = 86400000;
    const periods = { daily: now - day, weekly: now - 7 * day, monthly: now - 30 * day };
    const blank = () => ({ requests: 0, tokens: 0, promptTokens: 0, inputTokens: 0, completionTokens: 0, outputTokens: 0,
      reasoningTokens: 0, cachedTokens: 0, toolCalls: 0, durationMs: 0, estimatedCost: 0, inputTruncated: 0 });
    const add = (target, event) => {
      target.requests++;
      target.tokens += event.tokens || 0;
      target.promptTokens += event.promptTokens ?? event.inputTokens ?? 0;
      target.inputTokens += event.inputTokens ?? event.promptTokens ?? 0;
      target.completionTokens += event.completionTokens ?? event.outputTokens ?? 0;
      target.outputTokens += event.outputTokens ?? event.completionTokens ?? 0;
      target.reasoningTokens += event.reasoningTokens || 0;
      target.cachedTokens += event.cachedTokens || 0;
      target.toolCalls += event.toolCalls || 0;
      target.durationMs += event.durationMs || 0;
      target.estimatedCost += event.estimatedCost || 0;
      if (event.inputTruncated) target.inputTruncated++;
      return target;
    };
    const result = {};
    for (const [name, since] of Object.entries(periods)) {
      result[name] = clean.filter((event) => event.at >= since).reduce(add, blank());
    }
    const group = (key) => {
      const map = {};
      for (const event of clean) {
        const name = event[key] || "Unknown";
        if (!map[name]) map[name] = blank();
        add(map[name], event);
      }
      return map;
    };
    result.byProvider = group("provider"); result.byModel = group("model"); result.byAgent = group("agent");
    result.byIntensity = group("intensity"); result.byProtocol = group("protocol");
    result.bySkill = {};
    for (const event of clean) for (const skill of event.skills || []) {
      if (!result.bySkill[skill]) result.bySkill[skill] = blank();
      add(result.bySkill[skill], event);
    }
    return result;
  }
  function resolveRunPlan(rawState, agent, provider, prompt = "", intensity = "balanced") {
    const clean = normalizeSkillsState(rawState);
    const profile = WORK_INTENSITIES[normalizeIntensity(intensity)];
    const reasoning = reasoningPlan(provider, profile.id);
    const promptText = str(prompt, 20000).toLowerCase();
    const skills = activeSkillsForAgent(clean, agent && agent.id).filter((skill) => {
      const id = skill.manifest.id;
      const explicit = promptText.includes(id) || promptText.includes(skill.manifest.displayName.toLowerCase());
      if (clean.permissionPolicy[id] === "deny" && !explicit) return false;
      if (clean.autoInvoke[id] === false && !explicit) return false;
      return true;
    });
    const permissions = [...new Set(skills.filter((skill) => clean.permissionPolicy[skill.manifest.id] !== "deny").flatMap((skill) => skill.manifest.permissions))].sort();
    return {
      intensity: profile.id, profile, reasoning, skillIds: skills.map((skill) => skill.manifest.id),
      permissions, permissionPolicy: Object.fromEntries(skills.map((skill) => [skill.manifest.id, clean.permissionPolicy[skill.manifest.id] || "ask"])),
      scopes: Object.fromEntries(skills.map((skill) => [skill.manifest.id, clean.scope[skill.manifest.id] || "global"])),
      budgets: { maxTokensCap: profile.maxTokensCap, toolRounds: profile.toolRounds, timeoutMs: profile.timeoutMs, parallelAgents: profile.parallelAgents, verification: profile.verification },
      costWarning: profile.costWarning || "", audit: { at: new Date().toISOString(), agentId: agent ? agent.id : "", providerId: provider ? provider.id : "", model: provider ? provider.model : "", nativeReasoning: reasoning.native }
    };
  }
  function skillPromptForAgent(rawState, agentId, prompt, intensity = "balanced") {
    const clean = normalizeSkillsState(rawState);
    const promptText = str(prompt, 20000).toLowerCase();
    const active = activeSkillsForAgent(clean, agentId).filter((skill) => {
      const id = skill.manifest.id;
      const explicit = promptText.includes(id) || promptText.includes(skill.manifest.displayName.toLowerCase());
      if (clean.permissionPolicy[id] === "deny" && !explicit) return false;
      if (clean.autoInvoke[id] === false && !explicit) return false;
      return true;
    });
    if (!active.length) return { text: "", skillIds: [] };
    const query = tokens(prompt);
    const scored = active.map((skill) => {
      const m = skill.manifest;
      const haystack = `${m.displayName} ${m.description} ${m.category} ${m.tags.join(" ")} ${m.triggers.join(" ")}`.toLowerCase();
      return { skill, score: query.reduce((sum, token) => sum + (haystack.includes(token) ? 1 : 0), 0) };
    }).sort((a, b) => b.score - a.score || a.skill.manifest.displayName.localeCompare(b.skill.manifest.displayName));
    const fullLimit = intensity === "eco" ? 2 : intensity === "max" ? 8 : intensity === "deep" ? 5 : 3;
    const charLimit = intensity === "eco" ? 12000 : intensity === "max" ? 60000 : intensity === "deep" ? 40000 : 24000;
    let text = "\n\nActive AgentForge skills (declarative instructions only; tool approval still applies):";
    const used = [];
    for (const { skill, score } of scored) {
      const m = skill.manifest;
      const block = used.length < fullLimit && (score > 0 || used.length < 2)
        ? `\n\n## Skill: ${m.displayName} v${m.version}\n${skill.instructions}`
        : `\n\n## Skill available: ${m.displayName} v${m.version}\n${m.description}`;
      if (text.length + block.length > charLimit) continue;
      text += block; used.push(m.id);
    }
    return { text, skillIds: used };
  }

  const WORK_INTENSITIES = Object.freeze({
    eco: { id: "eco", label: "Eco", description: "Fast, low-cost answers with small budgets.", maxTokensCap: 1024, toolRounds: 2, timeoutMs: 45000, parallelAgents: 1, verification: "basic", costWarning: "" },
    balanced: { id: "balanced", label: "Balanced", description: "Everyday quality, speed, and cost.", maxTokensCap: 4096, toolRounds: 6, timeoutMs: 120000, parallelAgents: 2, verification: "standard", costWarning: "" },
    deep: { id: "deep", label: "Deep", description: "More reasoning, tools, and verification for hard work.", maxTokensCap: 8192, toolRounds: 10, timeoutMs: 300000, parallelAgents: 3, verification: "deep", costWarning: "Deep can use more tokens and time than Balanced." },
    max: { id: "max", label: "Max", description: "Maximum effort and verification. Slowest and most expensive.", maxTokensCap: 16384, toolRounds: 16, timeoutMs: 600000, parallelAgents: 4, verification: "maximum", costWarning: "Max can be slow and expensive. Use it for difficult, high-value work." }
  });
  function normalizeIntensity(value, fallback = "balanced") { return WORK_INTENSITIES[value] ? value : fallback; }
  function providerPreset(provider) {
    if (!provider) return null;
    return PROVIDER_PRESETS.find((preset) => preset.id === provider.presetId) || null;
  }
  function providerCapabilities(provider) {
    const clean = provider && provider.protocol ? provider : normalizeProvider(provider || { type: "demo" });
    const preset = providerPreset(clean);
    const protocol = clean && clean.type !== "demo" ? normalizeProtocol(clean.protocol, preset ? preset.protocol : "openai-compatible") : "";
    const adapter = clean && clean.adapter ? clean.adapter : protocol ? protocolInfo(protocol).adapter : "openai-chat";
    const capabilities = preset ? [...preset.capabilities] : adapter === "ollama" ? ["chat", "streaming", "tools", "embeddings"] : ["chat", "streaming", "tools"];
    const modelDiscovery = clean && clean.type === "demo" ? false
      : adapter === "bedrock-converse" || adapter === "cohere-chat" ? false
      : preset && clean.presetId !== "custom-openai" && protocol === preset.protocol ? preset.modelDiscovery
      : true;
    return { adapter, protocol, protocolLabel: protocol ? protocolInfo(protocol).label : "Offline Demo",
      presetId: preset ? preset.id : clean && clean.presetId || "custom-openai",
      label: preset ? preset.label : "Custom provider",
      capabilities, modelDiscovery,
      setupRequired: adapter === "bedrock-converse" ? "AWS SigV4 signing is not available in the browser/Android shell. Use a compatible gateway or the Windows bridge when available." : "" };
  }
  const REASONING_LEVELS = Object.freeze([
    { id: "auto", label: "Auto", description: "Follow the Eco/Balanced/Deep/Max intensity." },
    { id: "off", label: "Off", description: "Lowest or disabled reasoning where the provider allows it." },
    { id: "low", label: "Low", description: "Fast, light reasoning." },
    { id: "high", label: "High", description: "Deep reasoning for hard problems." },
    { id: "max", label: "Max", description: "Maximum reasoning the model exposes; slowest and most expensive." }
  ]);
  function normalizeReasoningLevel(value) {
    const id = str(value, 20).toLowerCase();
    return REASONING_LEVELS.some((level) => level.id === id) ? id : "auto";
  }
  function reasoningPlan(provider, intensityValue, reasoningLevelValue = "auto", options = {}) {
    const intensity = WORK_INTENSITIES[normalizeIntensity(intensityValue)];
    const reasoningLevel = normalizeReasoningLevel(reasoningLevelValue);
    const explicit = reasoningLevel !== "auto";
    const model = str(provider && provider.model, 200).toLowerCase();
    const presetId = provider && provider.presetId || "";
    const adapter = providerCapabilities(provider).adapter;
    /* Effective output is the smaller of the configured maximum and the
       intensity cap. Thinking budgets are clamped to it (leaving room for
       the answer) and the note states the applied value; previously the
       note quoted the requested budget even when the request builder had
       clamped it or dropped thinking entirely below Anthropic's minimum. */
    const configuredMaxOutputTokens = tokenLimitValue(
      provider && (provider.maxOutputTokens ?? provider.maxTokens), "output", TOKEN_LIMITS.output.defaultValue);
    const outputOverride = Math.round(Number(options && options.maxOutputTokensOverride) || 0);
    const effectiveOutputTokens = outputOverride > 0
      ? Math.max(TOKEN_LIMITS.output.min, Math.min(outputOverride, TOKEN_LIMITS.output.max))
      : Math.max(TOKEN_LIMITS.output.min,
        Math.min(configuredMaxOutputTokens, intensity.maxTokensCap));
    const fallbackNote = explicit
      ? `Reasoning ${reasoningLevel} cannot be sent natively for this provider/model, so AgentForge only adjusts token, tool, time, and verification budgets.`
      : "Native reasoning control is not known for this provider/model, so AgentForge only adjusts token, tool, time, and verification budgets.";
    const plan = { intensity: intensity.id, reasoningLevel, native: false, supported: false, label: "Budget fallback", patch: {}, maxTokensCap: Math.max(intensity.maxTokensCap, effectiveOutputTokens),
      configuredMaxOutputTokens, effectiveOutputTokens,
      toolRounds: intensity.toolRounds, timeoutMs: intensity.timeoutMs, parallelAgents: intensity.parallelAgents, verification: intensity.verification,
      costWarning: intensity.costWarning || (reasoningLevel === "max" ? "Max reasoning is the slowest and most expensive setting." : ""),
      note: fallbackNote };
    const autoEffort = { eco: "low", balanced: "medium", deep: "high", max: "high" }[intensity.id];
    const effort = explicit ? { off: "low", low: "low", high: "high", max: "high" }[reasoningLevel] : autoEffort;
    const autoBudget = { eco: 1024, balanced: 4096, deep: 8192, max: 16384 }[intensity.id];
    const budget = explicit ? { off: 0, low: 1024, high: 8192, max: 16384 }[reasoningLevel] : autoBudget;
    const offNote = reasoningLevel === "off" ? " Off sends the lowest or disabled setting this API exposes; the model may still reason internally." : "";
    const maxNote = reasoningLevel === "max" ? " Max is the highest setting this model family exposes here." : "";
    const smallOutputNote = (value) => ["high", "xhigh", "max"].includes(value) && effectiveOutputTokens < 1024
      ? ` Warning: effective output is only ${effectiveOutputTokens} tokens, so high reasoning may consume it before an answer appears; raise maximum output or intensity.`
      : "";
    const native = (label, patch, note, extra = {}) => ({ ...plan, native: true, supported: true, label, patch,
      ...extra, note: note + offNote + maxNote + smallOutputNote(extra.effortValue || effort) });
    if (!provider || provider.type === "demo") return { ...plan, label: "Demo budget", note: "Demo mode has no model reasoning control; intensity and reasoning level only change local budgets and verification wording." };
    /* Native reasoning fields are sent only for the matching provider
       preset. A third-party gateway reached through a native-looking
       protocol (custom preset + OpenAI/Anthropic/Gemini protocol) may
       reject unknown reasoning/thinking fields, so it gets the honest
       budget fallback instead. */
    const gatewayNote = (family) => ({ ...plan,
      note: `Reasoning ${explicit ? reasoningLevel : "control"} cannot be sent natively to this third-party gateway endpoint, so no ${family} field is sent; choose the matching provider preset if this endpoint is the official API. AgentForge only adjusts token, tool, time, and verification budgets.` });
    if (adapter === "anthropic-messages") {
      if (presetId !== "anthropic") return gatewayNote("Anthropic thinking");
      if (/claude-(opus|sonnet|haiku)-5|claude-5/.test(model)) {
        if (reasoningLevel === "off") return native("Adaptive effort off", { output_config: { effort: "low" } },
          "No adaptive thinking block is sent and effort is low; this family cannot fully disable reasoning.", { effortValue: "low" });
        const value = explicit ? { low: "low", high: "high", max: "max" }[reasoningLevel]
          : (intensity.id === "max" ? "max" : autoEffort);
        return native("Adaptive effort", { thinking: { type: "adaptive" }, output_config: { effort: value } },
          `Adaptive thinking effort ${value} is sent for this model family.`, { effortValue: value });
      }
      if (/claude-(opus|sonnet|haiku)-4|claude-3-7/.test(model)) {
        if (reasoningLevel === "off") return native("Thinking off", {}, "No thinking block is sent.", { appliedThinkingBudget: 0 });
        const applied = Math.min(budget, Math.max(0, effectiveOutputTokens - 256));
        if (applied < 1024) {
          return native("Thinking omitted (output too small)",
            { thinking: { type: "enabled", budget_tokens: budget } },
            `Thinking is omitted: Anthropic requires a budget of at least 1,024 tokens below the effective output limit of ${effectiveOutputTokens} tokens, so no thinking block is sent. Raise maximum output or intensity to enable it.`,
            { appliedThinkingBudget: 0 });
        }
        return native("Thinking budget", { thinking: { type: "enabled", budget_tokens: budget } },
          applied < budget
            ? `Thinking budget: ${applied.toLocaleString("en-US")} tokens applied (requested ${budget.toLocaleString("en-US")}, capped inside the effective output limit of ${effectiveOutputTokens.toLocaleString("en-US")} tokens).`
            : `Thinking budget: ${budget.toLocaleString("en-US")} tokens, inside the effective output limit of ${effectiveOutputTokens.toLocaleString("en-US")} tokens.`,
          { appliedThinkingBudget: applied });
      }
      return plan;
    }
    if (adapter === "gemini-generate-content") {
      if (presetId !== "google-gemini") return gatewayNote("Gemini thinking");
      if (/gemini-3/.test(model)) {
        const isFlash = /flash|lite/.test(model);
        /* Gemini 3 cannot fully disable thinking. Flash/Lite accept
           "minimal"; Pro accepts only low/high, so Off/Low/Balanced all
           map to low there instead of sending an invalid "medium". */
        const value = reasoningLevel === "off" ? (isFlash ? "minimal" : "low")
          : explicit ? { low: "low", high: "high", max: "high" }[reasoningLevel]
          : isFlash ? autoEffort : (intensity.id === "deep" || intensity.id === "max" ? "high" : "low");
        return native("Thinking level", { generationConfig: { thinkingConfig: { thinkingLevel: value } } },
          reasoningLevel === "off"
            ? `Gemini 3 cannot fully disable thinking; thinking level ${value} is the lowest this model accepts.`
            : `Thinking level ${value} is sent for this model family${reasoningLevel === "max" ? " (high is its ceiling)" : ""}.`,
          { effortValue: value });
      }
      if (/gemini-2\.5/.test(model)) {
        const isPro = /pro/.test(model);
        const minimum = isPro ? 128 : 0;
        const requested = reasoningLevel === "off" ? minimum : budget;
        let applied = Math.min(requested, Math.max(0, effectiveOutputTokens - 256));
        if (applied < minimum) applied = minimum < effectiveOutputTokens ? minimum : 0;
        const note = reasoningLevel === "off"
          ? (isPro
            ? `Gemini 2.5 Pro cannot disable thinking; the minimum thinking budget of 128 tokens is sent.`
            : "Thinking budget 0 is sent, which disables thinking on this model.")
          : applied === 0
            ? `Thinking budget is omitted because the effective output limit of ${effectiveOutputTokens} tokens cannot fit this model's minimum thinking budget; the model default applies. Raise maximum output or intensity.`
            : applied < requested
              ? `Thinking budget: ${applied.toLocaleString("en-US")} tokens applied (requested ${requested.toLocaleString("en-US")}, capped inside the effective output limit of ${effectiveOutputTokens.toLocaleString("en-US")} tokens).`
              : `Thinking budget: ${requested.toLocaleString("en-US")} tokens.`;
        return native("Thinking budget",
          { generationConfig: { thinkingConfig: { thinkingBudget: requested } } }, note,
          { appliedThinkingBudget: applied });
      }
      return plan;
    }
    if (adapter === "ollama") {
      if (/qwen3|deepseek-r1|gpt-oss|magistral|thinking/.test(model)) {
        const think = explicit ? reasoningLevel !== "off" : intensity.id !== "eco";
        return native("Thinking on/off", { think },
          `This local model family exposes thinking on/off, not effort levels, so Low/High/Max all mean on${explicit ? "" : " and Eco means off"}.`,
          { effortValue: think ? "high" : "low" });
      }
      return plan;
    }
    if (adapter === "bedrock-converse") return { ...plan, label: "Setup required", note: providerCapabilities(provider).setupRequired };
    if (presetId === "deepseek" && /reasoner|deepseek-v4|thinking/.test(model)) {
      if (reasoningLevel === "max" || (!explicit && intensity.id === "max")) return native("Reasoning effort", { reasoning_effort: "max" }, "Maximum reasoning effort is sent for this model.", { effortValue: "max" });
      if (reasoningLevel === "high" || (!explicit && intensity.id === "deep")) return native("Reasoning effort", { reasoning_effort: "high" }, "High reasoning effort is sent for this model.", { effortValue: "high" });
      return { ...plan, note: "This model does not expose an off/low effort level here, so Off/Low and Eco/Balanced cannot reduce its internal reasoning; only local budgets change." };
    }
    if (presetId === "xai" && /grok-4|grok-3-mini/.test(model)) {
      const value = effort === "high" ? "high" : "low";
      return native("Reasoning effort", { reasoning_effort: value },
        `Reasoning effort ${value} is sent; this family exposes only low/high and cannot disable reasoning${reasoningLevel === "max" ? ", so Max means high" : ""}.`,
        { effortValue: value });
    }
    if (presetId === "groq" && /gpt-oss|qwen3|deepseek-r1/.test(model)) {
      return native("Reasoning effort", { reasoning_effort: effort },
        `Reasoning effort ${effort} is sent for this model family${reasoningLevel === "off" ? "; it cannot fully disable reasoning, so Off means low" : reasoningLevel === "max" ? "; high is its ceiling, so Max means high" : ""}.`,
        { effortValue: effort });
    }
    if (["tokenrouter", "opencode-zen"].includes(presetId) &&
        /(deepseek|glm|qwen3|gpt-5|(^|[-/])o[134](-|$)|claude|gemini|grok|kimi|thinking|reasoner)/.test(model)) {
      /* These named gateways pass reasoning_effort through to reasoning
         models (verified shape for DeepSeek/GLM-class models). Only
         low/high are sent, plus max for DeepSeek which exposes it; if a
         gateway/model rejects the field, the run loop retries once with
         budget fallback only. Off cannot disable gateway reasoning, so
         it honestly maps to low. */
      const isDeepSeek = /deepseek/.test(model);
      const value = reasoningLevel === "off" || reasoningLevel === "low" ? "low"
        : reasoningLevel === "high" ? "high"
        : reasoningLevel === "max" ? (isDeepSeek ? "max" : "high")
        : intensity.id === "max" && isDeepSeek ? "max"
        : intensity.id === "deep" || intensity.id === "max" ? "high" : "low";
      return native("Gateway reasoning effort", { reasoning_effort: value },
        `Reasoning effort ${value} is sent through this gateway for this reasoning model${reasoningLevel === "off" ? "; gateway reasoning cannot be fully disabled, so Off means low" : reasoningLevel === "max" && !isDeepSeek ? "; high is the highest level sent for this model family, so Max means high" : ""}. If the gateway rejects the field, AgentForge retries once with budget fallback only.`,
        { effortValue: value });
    }
    if (presetId === "openrouter" && /(gpt-5|(^|[-/])o1|(^|[-/])o3|(^|[-/])o4|claude|gemini-2\.5|gemini-3|deepseek-r1|qwen3|thinking)/.test(model)) {
      const value = reasoningLevel === "off" ? "none" : effort;
      return native("Gateway reasoning", { reasoning: { effort: value } },
        `OpenRouter gateway reasoning effort ${value} is sent because the selected model name indicates reasoning support${reasoningLevel === "max" ? "; high is the highest level sent here" : ""}.`,
        { effortValue: value });
    }
    if (["openai", "azure-openai"].includes(presetId) &&
        /(gpt-5|gpt-[6-9]|(^|[-/])o1|(^|[-/])o3|(^|[-/])o4|codex)/.test(model)) {
      const isOSeries = /(^|[-/])o[134](-|$)/.test(model);
      const maxEffort = /gpt-5\.[2-9]|gpt-[6-9]/.test(model) ? "xhigh" : "high";
      /* o-series and Codex models reject reasoning_effort "minimal";
         their floor is "low". Only GPT-5-family models accept minimal. */
      const value = reasoningLevel === "off" ? (isOSeries || /codex/.test(model) ? "low" : "minimal")
        : reasoningLevel === "max" || (!explicit && intensity.id === "max") ? maxEffort : effort;
      return native("Reasoning effort",
        adapter === "openai-responses" ? { reasoning: { effort: value } } : { reasoning_effort: value },
        `Reasoning effort ${value} is sent for this model family${reasoningLevel === "off" && value === "low" ? "; this family cannot disable reasoning and rejects \"minimal\", so Off means low" : ""}.`,
        { effortValue: value });
    }
    if (["openai-chat", "openai-responses"].includes(adapter) &&
        /(gpt-5|gpt-[6-9]|(^|[-/])o1|(^|[-/])o3|(^|[-/])o4|codex|claude|gemini)/.test(model)) {
      return gatewayNote("OpenAI reasoning");
    }
    return plan;
  }
  function toolDefinitionsForAdapter(tools, adapter) {
    const list = Array.isArray(tools) ? tools : [];
    const plain = list.map((tool) => {
      const fn = tool && tool.function ? tool.function : tool;
      return { name: str(fn && fn.name, 128), description: str(fn && fn.description, 2000), parameters: fn && fn.parameters && typeof fn.parameters === "object" ? fn.parameters : { type: "object" } };
    }).filter((tool) => tool.name);
    if (adapter === "anthropic-messages") return plain.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
    if (adapter === "gemini-generate-content") return plain.length ? [{ functionDeclarations: plain.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) }] : [];
    if (adapter === "bedrock-converse") return plain.map((tool) => ({ toolSpec: { name: tool.name, description: tool.description, inputSchema: { json: tool.parameters } } }));
    if (adapter === "openai-responses") return plain.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.parameters }));
    return plain.map((tool) => ({ type: "function", function: tool }));
  }
  function estimateMessageTokens(message) {
    if (!message || typeof message !== "object") return 4;
    let text = typeof message.content === "string" ? message.content : JSON.stringify(message.content || "");
    if (Array.isArray(message.tool_calls)) text += JSON.stringify(message.tool_calls);
    if (message.name) text += message.name;
    if (message.tool_call_id || message.toolCallId) text += message.tool_call_id || message.toolCallId;
    let attachmentTokens = 0;
    if (Array.isArray(message.attachments)) {
      text += attachmentContextText(message.attachments);
      attachmentTokens = message.attachments.reduce((sum, attachment) => sum +
        (attachment.kind === "image" && attachment.previewDataUrl ? 1000 : 0) +
        (!attachment.extractedText ? Math.max(0, Math.min(200000, Number(attachment.estimatedTokens) || 0)) : 0), 0);
    }
    return 4 + estimateTokens(text) + attachmentTokens;
  }
  function estimateToolTokens(tools) {
    return (Array.isArray(tools) ? tools : []).reduce((sum, tool) => sum + 8 + estimateTokens(JSON.stringify(tool || {})), 0);
  }
  function applyInputTokenBudget(messages, tools, limitValue) {
    const limit = tokenLimitValue(limitValue, "input", TOKEN_LIMITS.input.defaultValue);
    const sourceMessages = (Array.isArray(messages) ? messages : []).map((message) => ({ ...message }));
    const sourceTools = Array.isArray(tools) ? [...tools] : [];
    /* Token counts are computed once per message. The previous version
       re-estimated every remaining message after each dropped unit
       (O(n^2) over full message text), which froze the UI for seconds on
       a few hundred long messages. */
    const tokenCache = new Map();
    const tokensOf = (message) => {
      if (!tokenCache.has(message)) tokenCache.set(message, estimateMessageTokens(message));
      return tokenCache.get(message);
    };
    const toolTokens = estimateToolTokens(sourceTools);
    const originalEstimatedInputTokens = sourceMessages.reduce((sum, message) => sum + tokensOf(message), 0) + toolTokens;
    let keptTools = [...sourceTools];
    let keptToolTokens = toolTokens;
    let droppedTools = 0;
    let droppedImages = 0;
    let droppedAttachments = 0;
    if (originalEstimatedInputTokens <= limit) {
      return { messages: sourceMessages, tools: keptTools, limit, originalEstimatedInputTokens,
        estimatedInputTokens: originalEstimatedInputTokens, truncated: false, droppedMessages: 0,
        droppedTools: 0, droppedImages: 0, droppedAttachments: 0, warning: "" };
    }
    const marker = "\n\n[AgentForge truncated older input to fit the configured input context token limit.]";
    const markerTokens = estimateTokens(marker);
    /* Truncate by estimated tokens, not characters: CJK text costs about
       one token per character, so the old (tokens * 4) character cap kept
       roughly 4x the budget for CJK input. Head and tail are kept because
       instructions sit at the start and the question at the end. */
    const sliceToTokens = (text, allowedTokens, fromEnd = false) => {
      if (allowedTokens <= 0) return "";
      let cost = 0;
      if (!fromEnd) {
        let end = 0;
        while (end < text.length) {
          const code = text.charCodeAt(end);
          const step = code >= 0xd800 && code <= 0xdbff && end + 1 < text.length ? 2 : 1;
          const charCost = (code >= 0x3040 && code <= 0x30ff) || (code >= 0x3400 && code <= 0x9fff) ||
            (code >= 0xac00 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xfaff) ? 1 : step / 4;
          if (cost + charCost > allowedTokens) break;
          cost += charCost; end += step;
        }
        return text.slice(0, end);
      }
      let start = text.length;
      while (start > 0) {
        let begin = start - 1;
        const code = text.charCodeAt(begin);
        if (code >= 0xdc00 && code <= 0xdfff && begin > 0) begin--;
        const first = text.charCodeAt(begin);
        const charCost = (first >= 0x3040 && first <= 0x30ff) || (first >= 0x3400 && first <= 0x9fff) ||
          (first >= 0xac00 && first <= 0xd7af) || (first >= 0xf900 && first <= 0xfaff) ? 1 : (start - begin) / 4;
        if (cost + charCost > allowedTokens) break;
        cost += charCost; start = begin;
      }
      return text.slice(start);
    };
    const truncateToTokens = (text, allowedTokens) => {
      if (estimateTokens(text) <= allowedTokens) return text;
      const room = Math.max(0, allowedTokens - markerTokens);
      if (room <= 0) return "";
      const head = sliceToTokens(text, Math.ceil(room * 0.7));
      const tail = sliceToTokens(text, room - estimateTokens(head), true);
      return head + marker + (tail ? "\n" + tail : "");
    };
    /* Shrink one message to an allowance shared across its content,
       attachment text, images, and tool-call arguments. Previously each
       attachment got the full allowance (10 attachments kept 10x the
       budget) and images were never dropped at all. */
    const truncateMessage = (message, allowedTokens) => {
      if (tokensOf(message) <= allowedTokens) return message;
      const copy = { ...message };
      let remaining = Math.max(0, allowedTokens - 4);
      const attachments = Array.isArray(copy.attachments) ? copy.attachments.map((a) => ({ ...a })) : null;
      if (attachments) {
        for (const attachment of attachments) {
          if (attachment.kind === "image" && attachment.previewDataUrl) {
            /* Keep an image only when it fits with room for text; the
               estimate already charges 1,000 tokens per image. */
            if (remaining >= 1200) remaining -= 1000;
            else { delete attachment.previewDataUrl; attachment.imageDropped = true; droppedImages++; }
          }
        }
      }
      const content = typeof copy.content === "string" ? copy.content : "";
      const attachmentTextTokens = attachments
        ? attachments.reduce((sum, a) => sum + estimateTokens(a.extractedText || ""), 0) : 0;
      const toolCallTokens = Array.isArray(copy.tool_calls)
        ? copy.tool_calls.reduce((sum, call) => sum + estimateTokens(JSON.stringify(call || {})), 0) : 0;
      const contentShare = attachmentTextTokens + toolCallTokens > 0
        ? Math.max(Math.min(remaining, 64), Math.floor(remaining *
            estimateTokens(content) / Math.max(1, estimateTokens(content) + attachmentTextTokens + toolCallTokens)))
        : remaining;
      copy.content = truncateToTokens(content, Math.min(remaining, contentShare));
      remaining = Math.max(0, remaining - estimateTokens(copy.content));
      if (attachments) {
        const keptAttachments = [];
        let attachmentsLeft = attachments.length;
        for (const attachment of attachments) {
          const headerTokens = 48 + estimateTokens(String(attachment.name || "")) * 2;
          if (remaining < headerTokens && !attachment.previewDataUrl) {
            /* Even the attachment header would break the budget. */
            droppedAttachments++;
            attachmentsLeft--;
            continue;
          }
          remaining = Math.max(0, remaining - headerTokens);
          if (typeof attachment.extractedText === "string" && attachment.extractedText) {
            /* Share the allowance across attachments instead of letting
               the first one consume it all. */
            const share = Math.max(0, Math.floor((remaining - headerTokens * (attachmentsLeft - 1)) / attachmentsLeft));
            attachment.extractedText = truncateToTokens(attachment.extractedText, share);
            remaining = Math.max(0, remaining - estimateTokens(attachment.extractedText));
          }
          attachmentsLeft--;
          keptAttachments.push(attachment);
        }
        copy.attachments = keptAttachments;
      }
      if (Array.isArray(copy.tool_calls)) {
        copy.tool_calls = copy.tool_calls.map((call) => {
          const fn = call && call.function ? call.function : {};
          const args = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments || {});
          const callOverhead = 16 + estimateTokens(String(fn.name || ""));
          remaining = Math.max(0, remaining - callOverhead);
          let nextArgs = args;
          if (estimateTokens(args) > remaining) {
            /* Keep arguments valid JSON instead of slicing mid-string. */
            nextArgs = "{\"_agentforge_truncated\":true}";
          }
          remaining = Math.max(0, remaining - estimateTokens(nextArgs));
          return { ...call, function: { ...fn, arguments: nextArgs } };
        });
      }
      tokenCache.set(copy, estimateMessageTokens(copy));
      return copy;
    };
    /* Group an assistant tool-call message with its tool results so budget
       trimming never orphans a call or a result. */
    const systemMessages = sourceMessages.filter((message) => message.role === "system");
    const rest = sourceMessages.filter((message) => message.role !== "system");
    const units = [];
    for (let i = 0; i < rest.length; i++) {
      const unit = [rest[i]];
      if (rest[i].role === "assistant" && Array.isArray(rest[i].tool_calls) && rest[i].tool_calls.length) {
        while (i + 1 < rest.length && rest[i + 1].role === "tool") unit.push(rest[++i]);
      }
      units.push({ messages: unit, tokens: unit.reduce((sum, m) => sum + tokensOf(m), 0) });
    }
    let droppedMessages = 0;
    let systemTokens = systemMessages.reduce((sum, m) => sum + tokensOf(m), 0);
    let unitTokens = units.reduce((sum, unit) => sum + unit.tokens, 0);
    let firstUnit = 0;
    while (units.length - firstUnit > 1 && systemTokens + unitTokens + keptToolTokens > limit) {
      unitTokens -= units[firstUnit].tokens;
      droppedMessages += units[firstUnit].messages.length;
      firstUnit++;
    }
    /* A kept window must not start with an orphan assistant/tool message:
       several providers reject a conversation that does not start with a
       user turn. */
    while (units.length - firstUnit > 1 && units[firstUnit].messages[0].role !== "user") {
      unitTokens -= units[firstUnit].tokens;
      droppedMessages += units[firstUnit].messages.length;
      firstUnit++;
    }
    let rows = [...systemMessages, ...units.slice(firstUnit).flatMap((unit) => unit.messages)];
    let rowsTokens = systemTokens + unitTokens;
    const shrinkRows = (predicate, budget) => {
      let remaining = budget;
      rows = rows.map((message) => {
        if (!predicate(message)) return message;
        const before = tokensOf(message);
        const allowed = Math.max(0, Math.min(before, remaining));
        remaining = Math.max(0, remaining - allowed);
        const next = truncateMessage(message, allowed);
        rowsTokens += tokensOf(next) - before;
        return next;
      });
    };
    if (rowsTokens + keptToolTokens > limit) {
      /* System text may not starve the actual conversation: cap it at
         half the limit (or whatever is left after the final unit), and
         drop excess system messages instead of truncating the final
         user message down to the marker alone. */
      const lastUnitTokens = units.length ? units[units.length - 1].tokens : 0;
      const systemBudget = Math.max(32, Math.min(systemTokens,
        limit - keptToolTokens - Math.min(lastUnitTokens, Math.floor(limit / 2))));
      const keptSystem = [];
      let systemRemaining = systemBudget;
      for (const message of systemMessages) {
        if (keptSystem.length && systemRemaining < 32) { droppedMessages++; continue; }
        keptSystem.push(message);
        systemRemaining -= Math.min(tokensOf(message), Math.max(0, systemRemaining));
      }
      if (keptSystem.length !== systemMessages.length) {
        rows = [...keptSystem, ...rows.slice(systemMessages.length)];
        rowsTokens = rows.reduce((sum, m) => sum + tokensOf(m), 0);
      }
      shrinkRows((m) => m.role === "system", systemBudget);
    }
    if (rowsTokens + keptToolTokens > limit && rows.length > 1) {
      /* Shrink older kept messages before the final one. */
      const last = rows[rows.length - 1];
      const othersBudget = Math.max(0, limit - keptToolTokens - Math.min(tokensOf(last), Math.max(64, Math.floor(limit / 2))));
      shrinkRows((m) => m !== last, othersBudget);
    }
    if (rowsTokens + keptToolTokens > limit && keptTools.length) {
      droppedTools = keptTools.length;
      keptTools = [];
      keptToolTokens = 0;
    }
    if (rowsTokens + keptToolTokens > limit && rows.length) {
      const lastIndex = rows.length - 1;
      const others = rows.slice(0, lastIndex).reduce((sum, m) => sum + tokensOf(m), 0);
      const before = tokensOf(rows[lastIndex]);
      rows[lastIndex] = truncateMessage(rows[lastIndex], Math.max(16, limit - others - keptToolTokens));
      rowsTokens += tokensOf(rows[lastIndex]) - before;
    }
    if (rowsTokens + keptToolTokens > limit) {
      /* Final safety pass: allocate what remains, final message last. */
      let remaining = Math.max(0, limit - keptToolTokens);
      rows = rows.map((message, index) => {
        const allowed = index === rows.length - 1 ? remaining
          : Math.max(0, Math.min(tokensOf(message), Math.floor(remaining / Math.max(1, rows.length - index))));
        remaining = Math.max(0, remaining - allowed);
        return truncateMessage(message, allowed);
      });
      rowsTokens = rows.reduce((sum, m) => sum + tokensOf(m), 0);
    }
    const estimatedInputTokens = rowsTokens + keptToolTokens;
    const truncated = droppedMessages > 0 || droppedTools > 0 || droppedImages > 0 || droppedAttachments > 0 ||
      estimatedInputTokens < originalEstimatedInputTokens;
    return { messages: rows, tools: keptTools, limit, originalEstimatedInputTokens, estimatedInputTokens,
      truncated, droppedMessages, droppedTools, droppedImages, droppedAttachments,
      warning: truncated ? `Input context limit applied: estimated input was reduced from ${originalEstimatedInputTokens.toLocaleString("en-US")} to ${estimatedInputTokens.toLocaleString("en-US")} tokens (limit ${limit.toLocaleString("en-US")}). Oldest history is removed first${droppedImages ? `; ${droppedImages} image attachment(s) were not sent` : ""}; token counts are estimates.` : "" };
  }

  function messageTextWithAttachments(message) {
    const base = str(message && message.content, LIMITS.text);
    const attachments = Array.isArray(message && message.attachments) ? message.attachments : [];
    if (!attachments.length) return base;
    return [base, attachmentContextText(attachments)].filter(Boolean).join("\n\n");
  }
  function imageAttachments(message, visionSupported) {
    if (!visionSupported || !Array.isArray(message && message.attachments)) return [];
    return message.attachments.filter((attachment) => attachment.kind === "image" && attachment.previewDataUrl);
  }
  function attachmentWarningsForProvider(provider, messages) {
    const images = (Array.isArray(messages) ? messages : []).flatMap((message) => Array.isArray(message.attachments) ? message.attachments.filter((item) => item.kind === "image") : []);
    if (!images.length || providerSupportsVision(provider)) return [];
    return [`${images.length} image attachment${images.length === 1 ? "" : "s"} were not sent as vision input because this provider/model is not known to support vision. Attachment metadata and extracted text were sent instead; choose a vision model for OCR/image reading.`];
  }
  function providerRequest(provider, messages, tools, intensityValue, stream = true, reasoningLevelValue = "auto", options = {}) {
    const cleanProvider = normalizeProvider(provider);
    const caps = providerCapabilities(cleanProvider);
    const plan = reasoningPlan(cleanProvider, intensityValue, reasoningLevelValue, options);
    const configuredMaxOutputTokens = cleanProvider.maxOutputTokens;
    const maxTokens = plan.effectiveOutputTokens;
    const budgeted = applyInputTokenBudget(messages, tools, cleanProvider.contextTokens);
    const visionSupported = providerSupportsVision(cleanProvider);
    const attachmentWarnings = attachmentWarningsForProvider(cleanProvider, budgeted.messages);
    const history = budgeted.messages;
    const budgetedTools = budgeted.tools;
    const system = history.filter((m) => m.role === "system").map((m) => str(m.content, LIMITS.text)).join("\n\n");
    const headers = { "Content-Type": "application/json" };
    let url = cleanProvider.baseUrl;
    let body;
    const addBearer = () => { if (cleanProvider.apiKey) headers.Authorization = `Bearer ${cleanProvider.apiKey}`; };
    if (caps.adapter === "anthropic-messages") {
      url = `${cleanProvider.baseUrl}/messages`;
      if (cleanProvider.apiKey) headers["x-api-key"] = cleanProvider.apiKey;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      const converted = [];
      for (const message of history.filter((m) => m.role !== "system")) {
        if (message.role === "tool") converted.push({ role: "user", content: [{ type: "tool_result", tool_use_id: message.tool_call_id || message.toolCallId || "call-1", content: str(message.content, 20000) }] });
        else if (message.role === "assistant" && Array.isArray(message.tool_calls) && message.tool_calls.length) {
          const content = [];
          if (message.content) content.push({ type: "text", text: str(message.content, LIMITS.text) });
          for (const call of message.tool_calls) {
            let input = {}; try { input = JSON.parse(call.function.arguments || "{}"); } catch { input = {}; }
            content.push({ type: "tool_use", id: call.id, name: call.function.name, input });
          }
          converted.push({ role: "assistant", content });
        } else {
          const images = imageAttachments(message, visionSupported);
          if (images.length && message.role !== "assistant") {
            converted.push({ role: "user", content: [
              { type: "text", text: messageTextWithAttachments(message) },
              ...images.map((attachment) => {
                const match = attachment.previewDataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/);
                return { type: "image", source: { type: "base64", media_type: match[1], data: match[2] } };
              })
            ] });
          } else converted.push({ role: message.role === "assistant" ? "assistant" : "user", content: messageTextWithAttachments(message) });
        }
      }
      const patch = { ...plan.patch };
      if (patch.thinking && patch.thinking.type === "enabled") {
        /* Use the plan's applied budget so the body matches the note the
           user was shown, including omission below Anthropic's minimum. */
        const budget = plan.appliedThinkingBudget !== undefined ? plan.appliedThinkingBudget
          : Math.min(patch.thinking.budget_tokens || 0, Math.max(0, maxTokens - 256));
        if (budget >= 1024) patch.thinking = { ...patch.thinking, budget_tokens: budget };
        else delete patch.thinking;
      }
      body = { model: cleanProvider.model, max_tokens: maxTokens, system: system || undefined, messages: converted, stream, ...patch };
      const definitions = toolDefinitionsForAdapter(budgetedTools, caps.adapter);
      if (definitions.length) body.tools = definitions;
    } else if (caps.adapter === "gemini-generate-content") {
      const action = stream ? "streamGenerateContent?alt=sse" : "generateContent";
      const modelPath = cleanProvider.model.replace(/^models\//, "");
      url = `${cleanProvider.baseUrl}/models/${encodeURIComponent(modelPath)}:${action}`;
      if (cleanProvider.apiKey) headers["x-goog-api-key"] = cleanProvider.apiKey;
      const toolNames = new Map();
      const contents = [];
      for (const message of history.filter((m) => m.role !== "system")) {
        if (message.role === "tool") {
          const name = message.name || toolNames.get(message.tool_call_id) || "tool";
          contents.push({ role: "user", parts: [{ functionResponse: { ...(message.tool_call_id ? { id: message.tool_call_id } : {}), name, response: { result: str(message.content, 20000) } } }] });
        } else if (message.role === "assistant" && Array.isArray(message.tool_calls) && message.tool_calls.length) {
          const parts = message.content ? [{ text: str(message.content, LIMITS.text) }] : [];
          for (const call of message.tool_calls) {
            toolNames.set(call.id, call.function.name);
            let args = {}; try { args = JSON.parse(call.function.arguments || "{}"); } catch { args = {}; }
            parts.push({ functionCall: { ...(call.id ? { id: call.id } : {}), name: call.function.name, args }, ...(call.thoughtSignature ? { thoughtSignature: str(call.thoughtSignature, 100000) } : {}) });
          }
          contents.push({ role: "model", parts });
        } else {
          const parts = [{ text: messageTextWithAttachments(message) }];
          if (message.role !== "assistant") for (const attachment of imageAttachments(message, visionSupported)) {
            const match = attachment.previewDataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/);
            parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
          }
          contents.push({ role: message.role === "assistant" ? "model" : "user", parts });
        }
      }
      const generationConfig = { maxOutputTokens: maxTokens, ...((plan.patch && plan.patch.generationConfig) || {}) };
      if (generationConfig.thinkingConfig && generationConfig.thinkingConfig.thinkingBudget !== undefined) {
        /* A budget of 0 is meaningful (thinking off on Flash/Lite) and
           must be sent; deleting it silently restored the model default,
           so "Off" was not off. The plan's applied value already encodes
           the Pro minimum and the output-cap clamp. */
        const budget = plan.appliedThinkingBudget !== undefined ? plan.appliedThinkingBudget
          : Math.min(generationConfig.thinkingConfig.thinkingBudget || 0, Math.max(0, maxTokens - 256));
        if (budget > 0 || generationConfig.thinkingConfig.thinkingBudget === 0) {
          generationConfig.thinkingConfig = { ...generationConfig.thinkingConfig, thinkingBudget: budget };
        } else delete generationConfig.thinkingConfig;
      }
      body = { systemInstruction: system ? { parts: [{ text: system }] } : undefined, contents, generationConfig };
      const definitions = toolDefinitionsForAdapter(budgetedTools, caps.adapter);
      if (definitions.length) body.tools = definitions;
    } else if (caps.adapter === "openai-responses") {
      url = `${cleanProvider.baseUrl}/responses`;
      if (cleanProvider.presetId === "azure-openai") { if (cleanProvider.apiKey) headers["api-key"] = cleanProvider.apiKey; }
      else addBearer();
      const input = [];
      for (const message of history.filter((m) => m.role !== "system")) {
        if (message.role === "tool") {
          input.push({ type: "function_call_output", call_id: message.tool_call_id || message.toolCallId || "call-1", output: str(message.content, 20000) });
        } else if (message.role === "assistant" && Array.isArray(message.tool_calls) && message.tool_calls.length) {
          if (message.content) input.push({ role: "assistant", content: [{ type: "output_text", text: str(message.content, LIMITS.text) }] });
          for (const call of message.tool_calls) input.push({ type: "function_call", call_id: call.id, name: call.function.name, arguments: str(call.function.arguments, 100000) || "{}" });
        } else {
          const content = [{ type: message.role === "assistant" ? "output_text" : "input_text", text: messageTextWithAttachments(message) }];
          if (message.role !== "assistant") for (const attachment of imageAttachments(message, visionSupported)) {
            content.push({ type: "input_image", image_url: attachment.previewDataUrl });
          }
          input.push({ role: message.role === "assistant" ? "assistant" : "user", content });
        }
      }
      body = { model: cleanProvider.model, instructions: system || undefined, input,
        max_output_tokens: maxTokens, stream, store: false, ...plan.patch };
      const definitions = toolDefinitionsForAdapter(budgetedTools, caps.adapter);
      if (definitions.length) { body.tools = definitions; body.tool_choice = "auto"; body.parallel_tool_calls = true; }
    } else if (caps.adapter === "cohere-chat") {
      url = `${cleanProvider.baseUrl}/chat`;
      addBearer();
      body = { model: cleanProvider.model, messages: history.map((m) => m.role === "tool" ? { role: "tool", tool_call_id: m.tool_call_id || m.toolCallId, content: m.content } : { role: m.role, content: messageTextWithAttachments(m) }),
        max_tokens: maxTokens, stream };
      const definitions = toolDefinitionsForAdapter(budgetedTools, caps.adapter);
      if (definitions.length) body.tools = definitions;
    } else if (caps.adapter === "bedrock-converse") {
      url = `${cleanProvider.baseUrl}/model/${encodeURIComponent(cleanProvider.model)}/converse${stream ? "-stream" : ""}`;
      body = { system: system ? [{ text: system }] : undefined,
        messages: history.filter((m) => m.role !== "system").map((m) => m.role === "tool"
          ? { role: "user", content: [{ toolResult: { toolUseId: m.tool_call_id || m.toolCallId || "call-1", content: [{ text: str(m.content, 20000) }] } }] }
          : { role: m.role === "assistant" ? "assistant" : "user", content: [{ text: messageTextWithAttachments(m) }] }),
        inferenceConfig: { maxTokens } };
      const definitions = toolDefinitionsForAdapter(budgetedTools, caps.adapter);
      if (definitions.length) body.toolConfig = { tools: definitions };
    } else if (caps.adapter === "ollama") {
      url = `${cleanProvider.baseUrl}/api/chat`;
      addBearer();
      const ollamaMessages = history.map((message) => {
        if (message.role === "tool") return { role: "tool", content: str(message.content, 20000), ...(message.name ? { tool_name: message.name } : {}), ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}) };
        const row = { role: message.role, content: messageTextWithAttachments(message) };
        const images = message.role !== "assistant" ? imageAttachments(message, visionSupported) : [];
        if (images.length) row.images = images.map((attachment) => attachment.previewDataUrl.split(",")[1]);
        if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
          row.tool_calls = message.tool_calls.map((call) => {
            let args = {}; try { args = JSON.parse(call.function.arguments || "{}"); } catch { args = {}; }
            return { ...(call.id ? { id: call.id } : {}), type: "function", function: { name: call.function.name, arguments: args } };
          });
        }
        return row;
      });
      body = { model: cleanProvider.model, messages: ollamaMessages, stream,
        options: { num_ctx: cleanProvider.contextTokens, num_predict: maxTokens }, ...plan.patch };
      const definitions = toolDefinitionsForAdapter(budgetedTools, caps.adapter);
      if (definitions.length) body.tools = definitions;
    } else {
      url = `${cleanProvider.baseUrl}/chat/completions`;
      if (cleanProvider.presetId === "azure-openai") { if (cleanProvider.apiKey) headers["api-key"] = cleanProvider.apiKey; }
      else addBearer();
      const chatMessages = history.map((message) => {
        const images = message.role !== "assistant" && message.role !== "tool" ? imageAttachments(message, visionSupported) : [];
        const row = { role: message.role, content: images.length ? [
          { type: "text", text: messageTextWithAttachments(message) },
          ...images.map((attachment) => ({ type: "image_url", image_url: { url: attachment.previewDataUrl } }))
        ] : messageTextWithAttachments(message) };
        if (message.role === "tool") { row.tool_call_id = message.tool_call_id || message.toolCallId || "call-1"; if (message.name) row.name = message.name; }
        if (Array.isArray(message.tool_calls) && message.tool_calls.length) row.tool_calls = message.tool_calls;
        return row;
      });
      body = { model: cleanProvider.model, messages: chatMessages, stream,
        ...(stream ? { stream_options: { include_usage: true } } : {}), ...plan.patch };
      if (caps.adapter === "openai-chat") body.max_completion_tokens = maxTokens;
      else body.max_tokens = maxTokens;
      const definitions = toolDefinitionsForAdapter(budgetedTools, caps.adapter);
      if (definitions.length) { body.tools = definitions; body.tool_choice = "auto"; }
    }
    return { url, headers, body, adapter: caps.adapter, protocol: caps.protocol, protocolLabel: caps.protocolLabel,
      plan, maxTokens, maxOutputTokens: maxTokens, configuredMaxOutputTokens,
      contextTokens: cleanProvider.contextTokens, inputContextTokens: cleanProvider.contextTokens,
      inputBudget: budgeted, estimatedInputTokens: budgeted.estimatedInputTokens,
      originalEstimatedInputTokens: budgeted.originalEstimatedInputTokens,
      inputTruncated: budgeted.truncated, inputWarning: budgeted.warning, attachmentWarnings, visionSupported };
  }
  function parseProviderResponse(provider, data) {
    const caps = providerCapabilities(provider);
    const adapter = caps.adapter;
    let content = "";
    let reasoning = "";
    let calls = [];
    let finishReason = "";
    if (adapter === "openai-responses") {
      const output = Array.isArray(data && data.output) ? data.output : [];
      const texts = [];
      for (const item of output) {
        if (!item || typeof item !== "object") continue;
        if (item.type === "message" && Array.isArray(item.content)) {
          for (const part of item.content) if (["output_text", "refusal", "text"].includes(part.type)) texts.push(part.text || part.refusal || "");
        } else if (item.type === "reasoning" && Array.isArray(item.summary)) {
          reasoning += item.summary.map((part) => part && part.text || "").join("");
        } else if (item.type === "function_call") {
          calls.push({ id: item.call_id || item.id, name: item.name, argumentsText: typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments || {}) });
        }
      }
      content = texts.join("") || str(data && data.output_text, LIMITS.text);
      finishReason = str(data && (data.status || (data.incomplete_details && data.incomplete_details.reason)), 80);
    } else if (adapter === "anthropic-messages") {
      const blocks = Array.isArray(data && data.content) ? data.content : [];
      content = blocks.filter((b) => b.type === "text").map((b) => b.text || "").join("");
      reasoning = blocks.filter((b) => b.type === "thinking").map((b) => b.thinking || "").join("");
      calls = blocks.filter((b) => b.type === "tool_use").map((b, i) => ({ id: b.id || `call-${i + 1}`, name: b.name, argumentsText: JSON.stringify(b.input || {}) }));
      finishReason = str(data && data.stop_reason, 80);
    } else if (adapter === "gemini-generate-content") {
      const candidate = data && data.candidates && data.candidates[0] || {};
      const parts = candidate.content && candidate.content.parts || [];
      content = parts.filter((part) => !part.thought).map((part) => part.text || "").join("");
      reasoning = parts.filter((part) => part.thought).map((part) => part.text || "").join("");
      calls = parts.filter((part) => part.functionCall).map((part, i) => ({ id: part.functionCall.id || `call-${i + 1}`, name: part.functionCall.name, argumentsText: JSON.stringify(part.functionCall.args || {}), thoughtSignature: str(part.thoughtSignature, 100000) }));
      finishReason = str(candidate.finishReason, 80);
    } else if (adapter === "cohere-chat") {
      const message = data && data.message || {};
      content = Array.isArray(message.content) ? message.content.map((part) => part.text || "").join("") : str(message.content, LIMITS.text);
      calls = (message.tool_calls || message.toolCalls || []).map((call, i) => ({ id: call.id || `call-${i + 1}`, name: call.function && call.function.name || call.name, argumentsText: typeof (call.function && call.function.arguments) === "string" ? call.function.arguments : JSON.stringify(call.function && call.function.arguments || call.parameters || {}) }));
      finishReason = str(data && data.finish_reason, 80);
    } else if (adapter === "bedrock-converse") {
      const blocks = data && data.output && data.output.message && data.output.message.content || [];
      content = blocks.map((block) => block.text || "").join("");
      reasoning = blocks.map((block) => block.reasoningContent && block.reasoningContent.text || "").join("");
      calls = blocks.filter((block) => block.toolUse).map((block, i) => ({ id: block.toolUse.toolUseId || `call-${i + 1}`, name: block.toolUse.name, argumentsText: JSON.stringify(block.toolUse.input || {}) }));
      finishReason = str(data && data.stopReason, 80);
    } else {
      const choice = data && data.choices && data.choices[0] || {};
      const message = adapter === "ollama" ? data && data.message : choice.message;
      content = message && message.content;
      if (Array.isArray(content)) content = content.map((part) => part && typeof part.text === "string" ? part.text : "").join("");
      if (message && typeof message.refusal === "string") content = `${content || ""}${message.refusal}`;
      reasoning = [message && message.reasoning, message && message.reasoning_content, message && message.thinking]
        .filter((value) => typeof value === "string").join("");
      calls = (message && Array.isArray(message.tool_calls) ? message.tool_calls : []).map((call, i) => ({ id: call.id || `call-${i + 1}`, name: call.function && call.function.name, argumentsText: typeof (call.function && call.function.arguments) === "string" ? call.function.arguments : JSON.stringify(call.function && call.function.arguments || {}) }));
      finishReason = str(choice.finish_reason || (data && data.done_reason), 80);
    }
    return { content: str(content, LIMITS.text), reasoning: str(reasoning, LIMITS.text), toolCalls: normalizeToolCalls(calls), usage: normalizeUsage(data),
      finishReason, protocol: caps.protocol, adapter };
  }
  /* A reasoning model can spend its whole output budget thinking and
     return zero content (observed live: 16,384 reasoning tokens, empty
     reply). Diagnose that explicitly instead of a blank/"empty" error,
     and suggest the raised budget for one automatic retry. */
  function emptyContentDiagnosis(result, requestMeta = {}) {
    const content = result && typeof result.content === "string" ? result.content : "";
    const reasoningChars = result && typeof result.reasoning === "string" ? result.reasoning.length : 0;
    const usage = result && result.usage || {};
    const reasoningTokens = Math.max(0, Math.round(Number(usage.reasoningTokens) || 0));
    const finishReason = str(result && result.finishReason, 80);
    const effective = Math.max(0, Math.round(Number(requestMeta.effectiveMaxOutputTokens) || 0));
    const empty = !content.trim() && !(result && Array.isArray(result.toolCalls) && result.toolCalls.length);
    const lengthFinish = /length|max[_ ]?tokens|incomplete/i.test(finishReason);
    const thinkingExhausted = empty && (reasoningTokens > 0 || reasoningChars > 0 || lengthFinish);
    const suggestedMaxOutputTokens = thinkingExhausted
      ? Math.min(TOKEN_LIMITS.output.max, Math.max(32768, (effective || 16384) * 2)) : 0;
    const warning = !empty ? ""
      : thinkingExhausted
        ? `The model spent its output budget on thinking${reasoningTokens ? ` (${reasoningTokens.toLocaleString("en-US")} reasoning tokens)` : ""} and returned no answer text. AgentForge can retry once with a raised output budget of ${suggestedMaxOutputTokens.toLocaleString("en-US")} tokens; if it still returns nothing, lower the reasoning level or raise maximum output in provider settings.`
        : "Provider returned an empty response with no answer text and no thinking output.";
    return { empty, thinkingExhausted, reasoningChars, reasoningTokens, finishReason,
      effectiveMaxOutputTokens: effective, suggestedMaxOutputTokens, warning };
  }
  function providerError(status, data, headers, apiKey) {
    const nested = data && data.response && data.response.error ? data.response.error : null;
    const raw = data && ((data.error && data.error.message) || (nested && nested.message) || data.message || (typeof data.error === "string" ? data.error : "")) || `Provider returned HTTP ${status}.`;
    let message = str(String(raw), 1000);
    if (apiKey) message = message.split(apiKey).join("[redacted-secret]");
    message = redactCodeSecrets(message);
    const retryRaw = headers && (headers["retry-after"] || headers["Retry-After"]);
    let retryAfter = Number(retryRaw) || 0;
    if (!retryAfter && retryRaw) {
      const when = Date.parse(retryRaw);
      if (Number.isFinite(when)) retryAfter = Math.max(0, Math.ceil((when - Date.now()) / 1000));
    }
    const errorType = data && ((data.error && (data.error.type || data.error.code || data.error.status)) || (nested && (nested.type || nested.code))) || "";
    const kind = status === 401 || status === 403 ? "auth" : status === 404 ? "not-found" : status === 408 ? "timeout" : status === 429 ? "rate-limit" : status >= 500 ? "provider" : "request";
    const freeLimit = /FreeUsageLimit/i.test(String(errorType) + message);
    const error = new Error(status === 429 ? `${freeLimit ? "Free usage limit reached for this model." : "Rate limit reached."} ${retryAfter ? `Retry after about ${Math.ceil(retryAfter / 60)} minute(s) (${retryAfter} seconds). ` : ""}${message}` : message);
    error.status = status; error.kind = kind; error.errorType = str(String(errorType), 120);
    error.retryAfterSeconds = retryAfter || null; error.retryAfterMs = retryAfter ? retryAfter * 1000 : null;
    error.retryable = [408, 409, 429, 500, 502, 503, 504].includes(status); error.freeUsageLimit = freeLimit;
    return error;
  }
  function modelDiscoveryRequest(provider) {
    const cleanProvider = normalizeProvider(provider);
    const caps = providerCapabilities(cleanProvider);
    if (!caps.modelDiscovery || !cleanProvider.baseUrl) return null;
    const headers = {};
    let url = `${cleanProvider.baseUrl}/models`;
    if (caps.adapter === "ollama") {
      url = `${cleanProvider.baseUrl}/api/tags`;
      if (cleanProvider.apiKey) headers.Authorization = `Bearer ${cleanProvider.apiKey}`;
    } else if (caps.adapter === "gemini-generate-content") {
      if (cleanProvider.apiKey) headers["x-goog-api-key"] = cleanProvider.apiKey;
    } else if (caps.adapter === "anthropic-messages") {
      if (cleanProvider.apiKey) headers["x-api-key"] = cleanProvider.apiKey;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
    } else if (cleanProvider.presetId === "azure-openai") {
      if (cleanProvider.apiKey) headers["api-key"] = cleanProvider.apiKey;
    } else if (cleanProvider.apiKey) headers.Authorization = `Bearer ${cleanProvider.apiKey}`;
    return { url, headers, adapter: caps.adapter, protocol: caps.protocol };
  }
  /* Per-model token limits reported by discovery endpoints. Field names
     differ per provider: Gemini inputTokenLimit/outputTokenLimit,
     Anthropic max_input_tokens/max_tokens, OpenRouter context_length +
     top_provider.max_completion_tokens, Groq context_window +
     max_completion_tokens, Mistral max_context_length, vLLM
     max_model_len, Ollama details/model_info context_length, etc.
     Only positive reported values are used; nothing is guessed. */
  function discoveredTokenLimit(item, kind) {
    if (!item || typeof item !== "object") return 0;
    const limits = TOKEN_LIMITS[kind] || TOKEN_LIMITS.input;
    const keys = kind === "input"
      ? ["inputTokenLimit", "input_token_limit", "max_input_tokens", "maxInputTokens",
         "context_length", "contextLength", "context_window", "contextWindow",
         "max_context_length", "maxContextLength", "max_model_len", "maxModelLen",
         "context_tokens", "contextTokens", "input_context_tokens", "inputContextTokens"]
      : ["outputTokenLimit", "output_token_limit", "max_output_tokens", "maxOutputTokens",
         "max_completion_tokens", "maxCompletionTokens", "max_tokens", "maxTokens",
         "output_tokens", "outputTokens"];
    const nested = [item.top_provider, item.topProvider, item.limits, item.details,
      item.architecture, item.capabilities, item.model_info, item.modelInfo]
      .filter((value) => value && typeof value === "object");
    const sources = [item, ...nested];
    for (const source of sources) {
      for (const key of keys) {
        const value = Number(source[key]);
        if (Number.isFinite(value) && value >= limits.min) return Math.min(limits.max, Math.round(value));
      }
      /* Ollama /api/show style: model_info: { "llama.context_length": N } */
      if (kind === "input") {
        for (const [key, raw] of Object.entries(source)) {
          if (!/\.context_length$/.test(key)) continue;
          const value = Number(raw);
          if (Number.isFinite(value) && value >= limits.min) return Math.min(limits.max, Math.round(value));
        }
      }
    }
    return 0;
  }
  function parseModelDiscoveryDetails(provider, data) {
    const adapter = providerCapabilities(provider).adapter;
    const raw = adapter === "ollama" || adapter === "gemini-generate-content" ? data && data.models : data && data.data;
    const byId = new Map();
    for (const item of Array.isArray(raw) ? raw : []) {
      if (adapter === "gemini-generate-content" && item && Array.isArray(item.supportedGenerationMethods) && !item.supportedGenerationMethods.includes("generateContent")) continue;
      const modelId = str(item && (item.id || item.name || item.model), 200).trim().replace(/^models\//, "");
      if (!modelId) continue;
      const detail = {
        id: modelId,
        contextTokens: discoveredTokenLimit(item, "input"),
        maxOutputTokens: discoveredTokenLimit(item, "output")
      };
      const previous = byId.get(modelId);
      if (!previous || (detail.contextTokens + detail.maxOutputTokens) > (previous.contextTokens + previous.maxOutputTokens)) byId.set(modelId, detail);
    }
    return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)).slice(0, 500);
  }
  function parseModelDiscovery(provider, data) {
    return parseModelDiscoveryDetails(provider, data).map((detail) => detail.id);
  }
  /* Patch for a provider when a discovered model is selected: the model
     name plus whichever limits the endpoint actually reported. Unreported
     limits are left untouched so a manual value is never overwritten. */
  function discoveredModelPatch(detail) {
    const patch = { model: str(detail && detail.id, 200).trim() };
    const contextTokens = discoveredTokenLimit(detail, "input") ||
      (Number(detail && detail.contextTokens) >= TOKEN_LIMITS.input.min
        ? Math.min(TOKEN_LIMITS.input.max, Math.round(Number(detail.contextTokens))) : 0);
    const maxOutputTokens = discoveredTokenLimit(detail, "output") ||
      (Number(detail && detail.maxOutputTokens) >= TOKEN_LIMITS.output.min
        ? Math.min(TOKEN_LIMITS.output.max, Math.round(Number(detail.maxOutputTokens))) : 0);
    if (contextTokens) { patch.contextTokens = contextTokens; patch.inputContextTokens = contextTokens; }
    if (maxOutputTokens) { patch.maxOutputTokens = maxOutputTokens; patch.maxTokens = maxOutputTokens; }
    return patch;
  }

  return {
    LIMITS, id, str, num, validHttpUrl, isPrivateOrReservedHost, isMetadataHost, normalizeProvider, normalizeAgent, normalizeState,
    createSseParser, createNdjsonParser, streamEventDelta, mergeToolCallFragments,
    normalizeToolCalls, parseToolArguments, builtinToolDefinitions,
    defaultState, exportState, parseImport, tokens, searchMemories, chunkText, searchDocuments,
    calculate, transformText, parseSse, validateJsonRpc, McpClient, estimateTokens, demoReply,
    validMediaUrl, normalizeMediaJob, normalizeMediaAsset, mediaCapabilities, validateMediaResponse,
    normalizePrompt, promptVariables, fillPrompt, searchPrompts, exportPrompts, parsePromptImport,
    normalizeCodePath, codeLanguage, isCodeTextPath, isSecretCodePath, normalizeCodeFile, normalizeCodeProject,
    normalizeCodeSnippet, codeProjectTemplate, codeOutline, codeSearch, codeReplace, diffLines,
    extractCodeProposal, parseCodeProposals, validateCodeProposal, codeProblems, diffHunks, rankCodeContextFiles, exactCodeEdit, parseCodingPlan, parseTestOutput, checkpointDiff, runEstimate, companionPollDelay, KEYBOARD_SHORTCUTS, resolveShortcut, normalizeReasoningLevel, REASONING_LEVELS, SCHEDULE_REPEATS, advanceSchedule, dueSchedules, nextScheduleRun, normalizeSchedule, redactCodeSecrets, codeContext, commandRisk, commandPlan, parseGitHubRepoUrl,
    selectGitHubTree, exportCodeProject, parseCodeProjectImport, crc32, createStoredZip, parseZipProject,
    SUPPORT_CONFIG, FEATURE_CATALOG, defaultSupport, normalizeSupport, validateLicenseKey,
    licenseCheckDigit, licenseStateFromKey, hasEntitlement, entitlementsFor, isProActive, planStatus,
    API_PROTOCOLS, TOKEN_LIMITS, normalizeProtocol, protocolInfo, parseTokenLimitInput, tokenLimitValue, formatTokenLimit, applyInputTokenBudget, estimateMessageTokens, estimateToolTokens, PROVIDER_PRESETS, FIRST_PARTY_SKILL_CATALOG, WORK_INTENSITIES, normalizeIntensity, providerPreset, providerCapabilities, reasoningPlan,
    providerRequest, parseProviderResponse, emptyContentDiagnosis, normalizeUsage, providerError, modelDiscoveryRequest, parseModelDiscovery, parseModelDiscoveryDetails, discoveredModelPatch,
    compareVersions, validateSkillManifest, parseSkillPack, emptySkillsState, normalizeSkillsState, installSkillPack,
    uninstallSkill, setSkillGlobalEnabled, setSkillAgentEnabled, skillEffectiveEnabled, activeSkillsForAgent,
    skillCatalogView, exportInstalledSkills, skillPromptForAgent, setSkillPreference, parsePortableSkillMarkdown, exportPortableSkill, resolveRunPlan, PERMISSION_MODES, permissionModeFor, toolPermissionDecision, aggregateUsage,
    normalizeConversation, normalizeConversationFolder, normalizeTombstones, memoryKey, mergeWorkspaceStates, recoverInterruptedMessages, sortConversations, searchConversations, conversationFolderCounts,
    conversationExportData, conversationsToMarkdown, parseConversationImport, applyConversationImport, undoConversationImport,
    classifyAttachment, normalizeAttachment, extractTextAttachment, extractPdfAttachment, attachmentContextText,
    providerSupportsVision, attachmentWarningsForProvider, COMPANION_SCOPES, normalizeCompanion, companionStatusLabel,
    normalizeQuotaSnapshot, quotaFromHeaders, usageBarModel, contextUsageModel, COMPACTION_POLICY, AUTO_COMPACT_PERCENT, compactionBudget, contextFillModel, autoCompactDecision,
    PERMISSION_EFFECTS, globMatch, normalizePermissionRule, normalizePermissionRules,
    normalizeWorkspaceRoots, normalizeCompactionMeta, normalizeToolOutputs, promptSlug,
    evaluatePermission, ApprovalLedger, argsDigest, LoopGuard, isInsideRoots, externalDirectoryDecision,
    messageTokens, planCompaction, CompactionGate, applyCompaction, forkConversation,
    StagedRevert, planChildAgent, ChildReportQueue, mergeConfigLayers, resolveLayeredConfig,
    parseCommandArgs, expandCommandTemplate, truncateToolOutput, summariseDiagnostics,
    toolActionResource, permissionDecisionForTool
  };
});
