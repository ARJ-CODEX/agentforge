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
    activity: 500, mediaJobs: 300, mediaAssets: 300, prompts: 2000, promptHistory: 200, text: 200000, name: 120, importBytes: 10 * 1024 * 1024, mediaBytes: 8 * 1024 * 1024,
    codeProjects: 30, codeFilesPerProject: 1000, codeFileChars: 524288, codeProjectChars: 4194304, codeOpenTabs: 30, codeCheckpoints: 20, codeSnippets: 500, codeLog: 200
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
      const url = new URL(str(value, 2048).trim());
      if (url.username || url.password) return "";
      url.hash = "";
      if (url.protocol === "https:") return url.toString().replace(/\/$/, "");
      if (url.protocol !== "http:" || !allowPrivateHttp) return "";
      const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
      const privateHost = host === "localhost" || host === "::1" || host === "0.0.0.0" ||
        /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith(".local") ||
        /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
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
      messages: (Array.isArray(raw.messages) ? raw.messages.slice(-LIMITS.messagesPerConversation) : []).map((m) => normalizeMessage(m, messageIds)).filter(Boolean),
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
    for (const item of arr(raw.files, 5000)) {
      const file = normalizeCodeFile(item, fileSeen);
      if (!file || paths.has(file.path.toLowerCase())) continue;
      const fileChars = file.content.length + file.draft.length;
      if (total + fileChars > LIMITS.codeProjectChars || files.length >= LIMITS.codeFilesPerProject) continue;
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
        if (!file || cpPaths.has(file.path.toLowerCase())) continue;
        if (cpTotal + file.content.length > LIMITS.codeProjectChars) continue;
        cpTotal += file.content.length;
        cpPaths.add(file.path.toLowerCase()); cpFiles.push({ path: file.path, content: file.content });
      }
      return { id: cleanId(cp.id, "checkpoint", checkpointSeen), label: str(cp.label, 200, "Checkpoint") || "Checkpoint",
        createdAt: num(cp.createdAt, Date.now(), 0, 4102444800000), files: cpFiles };
    }).filter(Boolean);
    return {
      id: cleanId(raw.id, "code-project", seen),
      name: str(raw.name, LIMITS.name, "Untitled project") || "Untitled project",
      description: str(raw.description, 1000),
      source: ["local","template","import","github"].includes(raw.source) ? raw.source : "local",
      sourceUrl: validHttpUrl(raw.sourceUrl, false),
      files, openFileIds: openFileIds.length ? openFileIds : (files[0] ? [files[0].id] : []),
      activeFileId: fileIds.has(raw.activeFileId) ? raw.activeFileId : (openFileIds[0] || (files[0] && files[0].id) || ""),
      checkpoints,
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
      const next = file.draft.replace(regex, (...args) => { fileReplacements++; return options.regex ? replacementText.replace(/\$(\d+)/g, (_m, n) => args[Number(n)] || "") : replacementText; });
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
    const fences = [...source.matchAll(/```([A-Za-z0-9_-]*)\n([\s\S]*?)```/g)];
    if (!fences.length) return null;
    const largest = fences.sort((a,b) => b[2].length - a[2].length)[0];
    return { language: largest[1] || "text", content: largest[2].replace(/\n$/, "").slice(0, LIMITS.codeFileChars) };
  }
  function redactCodeSecrets(text) {
    const keyName = "[\\w-]*(?:api[_-]?key|apikey|access[_-]?token|accesstoken|auth[_-]?token|refresh[_-]?token|client[_-]?secret|clientsecret|private[_-]?key|password|passwd|secret|credential)";
    return String(text || "")
      .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted-secret]")
      .replace(/\b(sk-ant-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{30,}|dop_v1_[A-Za-z0-9]{32,})\b/g, "[redacted-secret]")
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted-secret]")
      .replace(/(Authorization\s*[:=]\s*(?:Bearer|Basic|Token)\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[redacted-secret]")
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g, "Bearer [redacted-secret]")
      .replace(/((?:x-api-key|api-key|cookie|set-cookie)\s*[:=]\s*)[^\s"',;}\]]{6,}/gi, "$1[redacted-secret]")
      .replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+(@)/gi, "$1[redacted-secret]$2")
      .replace(new RegExp(`(["']?${keyName}["']?\\s*[:=]\\s*)["'][^"']+["']`, "gi"), "$1\"[redacted-secret]\"")
      .replace(new RegExp(`(["']?${keyName}["']?\\s*[:=]\\s*)[^\\s"',;}\\]]{6,}`, "gi"), "$1[redacted-secret]");
  }
  function codeContext(project, activeFileId, mode = "active", maxChars = 60000) {
    const clean = normalizeCodeProject(project); if (!clean) return "";
    const active = clean.files.find((f) => f.id === activeFileId) || clean.files[0];
    let files = mode === "project" ? clean.files : mode === "open" ? clean.files.filter((f) => clean.openFileIds.includes(f.id)) : active ? [active] : [];
    files = files.filter((f) => !isSecretCodePath(f.path));
    let output = `Project: ${clean.name}\nFiles:\n${clean.files.map((f) => `- ${f.path}${isSecretCodePath(f.path) ? " (secret file excluded)" : ""}`).join("\n")}\n`;
    for (const file of files) {
      const chunk = `\n--- ${file.path} (${file.language}) ---\n${redactCodeSecrets(file.draft)}\n`;
      if (output.length + chunk.length > maxChars) { output += `\n--- ${file.path} truncated for context limit ---\n${redactCodeSecrets(file.draft).slice(0, Math.max(0, maxChars - output.length))}`; break; }
      output += chunk;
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
      [/\b(deploy|publish|release)\b/i, "May publish or deploy software."]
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
      add("Install dependencies", "npm install", "Install declared Node.js dependencies.");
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
      project: { ...clean, checkpoints: [], log: [], files: clean.files.filter((f) => !isSecretCodePath(f.path)).map((f) => ({ path: f.path, content: redactCodeSecrets(f.draft) })) } };
  }
  function parseCodeProjectImport(text) {
    if (typeof text !== "string" || text.length > LIMITS.importBytes) throw new Error("Project import is too large.");
    let parsed; try { parsed = JSON.parse(text); } catch { throw new Error("Project import is not valid JSON."); }
    const raw = parsed && parsed.type === "code-project" ? parsed.project : parsed;
    const project = normalizeCodeProject(raw);
    if (!project || !project.files.length) throw new Error("Project import contains no supported text files.");
    project.id = id("code-project"); project.source = "import";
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
      conversations: [], memories: [], documents: [], tasks: [], workflows: [], mcpServers: [], mediaJobs: [], mediaAssets: [], prompts: [], promptHistory: [], codeProjects: [codeProjectTemplate("web")], codeSnippets: [],
      activity: [], support: defaultSupport(), settings: { activeAgentId: agents[0].id, activeConversationId: "", theme: "dark", motion: "system", requireToolApproval: true, activeCodeProjectId: "", codeWrap: false, codeFontSize: 14, codeTabSize: 2 },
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
    const conversationSeen = new Set();
    const conversations = arr(raw.conversations, LIMITS.conversations).map((c) => normalizeConversation(c, conversationSeen, agentSet)).filter(Boolean);
    for (const c of conversations) if (!agentSet.has(c.agentId)) c.agentId = agents[0].id;
    const settings = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
    return {
      version: 1, providers, agents, conversations,
      memories: (() => { const s = new Set(); return arr(raw.memories, LIMITS.memories).map((m) => normalizeMemory(m, s)).filter(Boolean); })(),
      documents: (() => { const s = new Set(); return arr(raw.documents, LIMITS.documents).map((d) => normalizeDocument(d, s)).filter(Boolean); })(),
      tasks: (() => { const s = new Set(); return arr(raw.tasks, LIMITS.tasks).map((t) => normalizeTask(t, s)).filter(Boolean); })(),
      workflows: (() => { const s = new Set(); return arr(raw.workflows, LIMITS.workflows).map((w) => normalizeWorkflow(w, s, agentSet)).filter(Boolean); })(),
      mcpServers: (() => { const s = new Set(); return arr(raw.mcpServers, LIMITS.mcpServers).map((server) => normalizeMcpServer(server, s)).filter(Boolean); })(),
      mediaJobs: (() => { const s = new Set(); return arr(raw.mediaJobs, 5000).map((j) => normalizeMediaJob(j, s)).filter(Boolean).slice(0, LIMITS.mediaJobs); })(),
      mediaAssets: (() => { const s = new Set(); return arr(raw.mediaAssets, 5000).map((a) => normalizeMediaAsset(a, s)).filter(Boolean).slice(0, LIMITS.mediaAssets); })(),
      prompts: (() => { const s = new Set(); return arr(raw.prompts, 5000).map((prompt) => normalizePrompt(prompt, s)).filter(Boolean).slice(0, LIMITS.prompts); })(),
      promptHistory: (() => { const s = new Set(); return arr(raw.promptHistory, LIMITS.promptHistory).map((item) => item && typeof item === "object" ? { id: cleanId(item.id, "prompt-use", s), promptId: str(item.promptId, 100), title: str(item.title, 200), target: str(item.target, 40), createdAt: num(item.createdAt, Date.now(), 0, 4102444800000) } : null).filter(Boolean); })(),
      codeProjects: (() => { const seenProjects = new Set(); const projects = arr(raw.codeProjects, 100).map((p) => normalizeCodeProject(p, seenProjects)).filter(Boolean).slice(0, LIMITS.codeProjects); return projects.length ? projects : fallback.codeProjects; })(),
      codeSnippets: (() => { const s = new Set(); return arr(raw.codeSnippets, 2000).map((snippet) => normalizeCodeSnippet(snippet, s)).filter(Boolean).slice(0, LIMITS.codeSnippets); })(),
      activity: (() => { const s = new Set(); return arr(raw.activity, LIMITS.activity).map((a) => a && typeof a === "object" ? {
        id: cleanId(a.id, "activity", s), type: str(a.type, 60, "info"),
        message: str(a.message, 1000), createdAt: num(a.createdAt, Date.now(), 0, 4102444800000)
      } : null).filter(Boolean); })(),
      support: normalizeSupport(raw.support),
      settings: {
        activeAgentId: agentSet.has(settings.activeAgentId) ? settings.activeAgentId : agents[0].id,
        activeConversationId: conversations.some((c) => c.id === settings.activeConversationId) ? settings.activeConversationId : "",
        theme: settings.theme === "light" ? "light" : "dark",
        motion: ["full", "reduced"].includes(settings.motion) ? settings.motion : "system",
        requireToolApproval: true,
        activeCodeProjectId: str(settings.activeCodeProjectId, 100),
        codeWrap: bool(settings.codeWrap, false),
        codeFontSize: Math.round(num(settings.codeFontSize, 14, 11, 22)),
        codeTabSize: [2,4].includes(settings.codeTabSize) ? settings.codeTabSize : 2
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
    clean.support = defaultSupport();
    for (const provider of clean.providers) provider.apiKey = "";
    for (const server of clean.mcpServers) server.authHeader = "";
    for (const project of clean.codeProjects) {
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
    for (const provider of state.providers) provider.apiKey = "";
    for (const server of state.mcpServers) server.authHeader = "";
    for (const project of state.codeProjects) {
      project.files = project.files.filter((f) => !isSecretCodePath(f.path));
      project.checkpoints = project.checkpoints.map((cp) => ({ ...cp, files: cp.files.filter((f) => !isSecretCodePath(f.path)) }));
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
        clientInfo: { name: "AgentForge", version: "1.0.0" }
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
  function streamEventDelta(event, providerType) {
    if (!event || typeof event !== "object") return { content: "", fragments: [], done: true };
    let content = "";
    if (providerType === "ollama") {
      content = str(event.message && event.message.content, LIMITS.text);
    } else {
      const delta = event.choices && event.choices[0] && event.choices[0].delta;
      if (delta && typeof delta.content === "string") content = delta.content;
      else if (delta && Array.isArray(delta.content)) content = delta.content.map((part) => part && typeof part.text === "string" ? part.text : "").join("");
    }
    return { content: content.slice(0, LIMITS.text), fragments: toolCallFragments(event, providerType),
      done: providerType === "ollama" ? event.done === true : false };
  }
  function mergeToolCallFragments(calls, fragments) {
    for (const fragment of fragments) {
      let call = calls[fragment.index];
      if (!call) call = calls[fragment.index] = { id: "", name: "", argumentsText: "" };
      if (fragment.id) call.id = fragment.id;
      if (fragment.name) call.name = (call.name + fragment.name).slice(0, 128);
      if (fragment.argsDelta) call.argumentsText = (call.argumentsText + fragment.argsDelta).slice(0, 100000);
    }
    return calls;
  }
  function normalizeToolCalls(calls) {
    const seen = new Set();
    return (Array.isArray(calls) ? calls : []).filter(Boolean).slice(0, 16).map((call, index) => {
      let callId = /^[A-Za-z0-9_-]{1,100}$/.test(call.id || "") ? call.id : `call-${index + 1}`;
      while (seen.has(callId)) callId = `${callId}-x`;
      seen.add(callId);
      return { id: callId, name: str(call.name, 128).trim(), argumentsText: str(call.argumentsText, 100000) };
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
      tool("create_task", "Create a task in the local task list. Requires user approval.", { title: { type: "string" }, notes: { type: "string" } }, ["title"])
    ];
  }
  return {
    LIMITS, id, str, num, validHttpUrl, normalizeProvider, normalizeAgent, normalizeState,
    createSseParser, createNdjsonParser, streamEventDelta, mergeToolCallFragments,
    normalizeToolCalls, parseToolArguments, builtinToolDefinitions,
    defaultState, exportState, parseImport, tokens, searchMemories, chunkText, searchDocuments,
    calculate, transformText, parseSse, validateJsonRpc, McpClient, estimateTokens, demoReply,
    validMediaUrl, normalizeMediaJob, normalizeMediaAsset, mediaCapabilities, validateMediaResponse,
    normalizePrompt, promptVariables, fillPrompt, searchPrompts, exportPrompts, parsePromptImport,
    normalizeCodePath, codeLanguage, isCodeTextPath, isSecretCodePath, normalizeCodeFile, normalizeCodeProject,
    normalizeCodeSnippet, codeProjectTemplate, codeOutline, codeSearch, codeReplace, diffLines,
    extractCodeProposal, redactCodeSecrets, codeContext, commandRisk, commandPlan, parseGitHubRepoUrl,
    selectGitHubTree, exportCodeProject, parseCodeProjectImport, crc32, createStoredZip, parseZipProject,
    SUPPORT_CONFIG, FEATURE_CATALOG, defaultSupport, normalizeSupport, validateLicenseKey,
    licenseCheckDigit, licenseStateFromKey, hasEntitlement, entitlementsFor, isProActive, planStatus
  };
});
