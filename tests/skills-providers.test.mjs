import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.join(import.meta.dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pack = JSON.parse(read("dist/skill-pack.json"));

test("first-party catalog has fourteen original A.R.J skills and valid pack", () => {
  assert.equal(Core.FIRST_PARTY_SKILL_CATALOG.length, 14);
  assert.equal(pack.skills.length, 14);
  assert.ok(pack.skills.every((skill) => skill.manifest.owner === "A.R.J"));
  assert.ok(pack.skills.every((skill) => skill.manifest.source.type === "first-party"));
  assert.equal(Core.parseSkillPack(pack).skills.length, 14);
  assert.match(read("skills-data.js"), /AgentForgeSkillPack/);
});

test("six A.R.J method skills are catalogued, installable, per-agent, and privacy-clean", () => {
  const ids = ["arjo-forge-app-development", "web-app-heavy-testing", "app-icon-framing",
    "capacitor-android-development", "desktop-app-development", "mcp-client-development"];
  const registry = JSON.parse(read("skills-registry.json"));
  for (const id of ids) {
    const catalogEntry = Core.FIRST_PARTY_SKILL_CATALOG.find((skill) => skill.id === id);
    assert.ok(catalogEntry, `${id} in catalog`);
    assert.equal(catalogEntry.owner, "A.R.J");
    assert.equal(catalogEntry.sourceType, "first-party");
    assert.ok(catalogEntry.permissions.length >= 2, `${id} declares permissions`);
    assert.ok(registry.skills.some((skill) => skill.id === id && skill.path === `skills/${id}`), `${id} in registry`);
    const manifest = JSON.parse(read(`skills/${id}/skill.json`));
    const instructions = read(`skills/${id}/SKILL.md`);
    assert.equal(manifest.id, id);
    assert.equal(manifest.safety.declarativeOnly, true);
    assert.equal(manifest.safety.secretsAllowed, false);
    assert.ok(manifest.tools.every((tool) => tool.approval === "always"));
    const packEntry = pack.skills.find((skill) => skill.manifest.id === id);
    assert.ok(packEntry, `${id} in pack`);
    assert.equal(packEntry.instructions, instructions);
    // Privacy audit: general A.R.J methods only, no private information.
    const blob = `${JSON.stringify(manifest)}\n${instructions}`;
    assert.doesNotMatch(blob, /[\w.+-]+@[\w-]+\.[\w.]+/, `${id} has no email address`);
    assert.doesNotMatch(blob, /\/home\/|~\/|MEMORY\.md|custom-skills|connector_search|skill_search/, `${id} has no private paths or internal tool names`);
    assert.doesNotMatch(blob, /(api[_-]?key|password|token|secret)\s*[:=]\s*\S+/i, `${id} has no credential values`);
  }
  let state = Core.installSkillPack(Core.emptySkillsState(), pack, { replace: true }).state;
  for (const id of ids) assert.equal(Core.skillEffectiveEnabled(state, "agent-1", id), false, `${id} starts disabled`);
  state = Core.setSkillGlobalEnabled(state, "mcp-client-development", true);
  state = Core.setSkillAgentEnabled(state, "agent-1", "mcp-client-development", false);
  assert.equal(Core.skillEffectiveEnabled(state, "agent-1", "mcp-client-development"), false);
  assert.equal(Core.skillEffectiveEnabled(state, "agent-2", "mcp-client-development"), true);
  const view = Core.skillCatalogView(Core.FIRST_PARTY_SKILL_CATALOG, state, "capacitor", "", "first-party", "agent-1");
  assert.ok(view.some((skill) => skill.id === "capacitor-android-development" && skill.installed));
});

test("skill install starts disabled and global/per-agent activation works", () => {
  let result = Core.installSkillPack(Core.emptySkillsState(), pack, { replace: true });
  let state = result.state;
  assert.equal(Object.keys(state.installed).length, 14);
  assert.equal(Core.activeSkillsForAgent(state, "agent-1").length, 0);
  state = Core.setSkillGlobalEnabled(state, "coding", true);
  assert.equal(Core.skillEffectiveEnabled(state, "agent-1", "coding"), true);
  state = Core.setSkillAgentEnabled(state, "agent-1", "coding", false);
  assert.equal(Core.skillEffectiveEnabled(state, "agent-1", "coding"), false);
  assert.equal(Core.skillEffectiveEnabled(state, "agent-2", "coding"), true);
  state = Core.setSkillAgentEnabled(state, "agent-1", "coding", null);
  assert.equal(Core.skillEffectiveEnabled(state, "agent-1", "coding"), true);
  state = Core.uninstallSkill(state, "coding");
  assert.equal(state.installed.coding, undefined);
});

test("catalog search/category/source/update view is accurate", () => {
  const one = { ...pack, skills: [pack.skills.find((skill) => skill.manifest.id === "coding")] };
  const state = Core.installSkillPack(Core.emptySkillsState(), one, { replace: true }).state;
  const view = Core.skillCatalogView(Core.FIRST_PARTY_SKILL_CATALOG, state, "code", "", "first-party", "agent-1");
  assert.ok(view.some((skill) => skill.id === "coding" && skill.installed));
  assert.equal(Core.skillCatalogView(Core.FIRST_PARTY_SKILL_CATALOG, state, "", "", "external", "agent-1").length, 0);
  assert.equal(Core.compareVersions("1.2.2", "1.10.0"), -1);
});

test("hostile skill packs reject code, secrets, false ownership, and approval bypass", () => {
  const clone = () => JSON.parse(JSON.stringify(pack.skills[0]));
  const wrap = (skill) => ({ app: "AgentForge", type: "skill-pack", version: 1, packId: "x", name: "X", packVersion: "1.0.0", owner: "Example", homepage: "https://example.com", license: "MIT", skills: [skill] });
  let skill = clone(); skill.manifest.safety.declarativeOnly = false;
  assert.throws(() => Core.parseSkillPack(wrap(skill)), /unsafe/i);
  skill = clone(); skill.manifest.safety.toolApproval = "never";
  assert.throws(() => Core.parseSkillPack(wrap(skill)), /unsafe/i);
  skill = clone(); skill.manifest.source.type = "external"; skill.manifest.owner = "A.R.J";
  assert.throws(() => Core.parseSkillPack(wrap(skill)), /first-party|owner/i);
  skill = clone(); skill.instructions += "\n<script>alert(1)</script>";
  assert.throws(() => Core.parseSkillPack(wrap(skill)), /active|unsafe/i);
  skill = clone(); skill.instructions += "\napi_key=sk-abcdefghijklmnopqrstuvwxyz123456";
  assert.throws(() => Core.parseSkillPack(wrap(skill)), /secret/i);
  skill = clone(); skill.manifest.permissions = ["run-anything"];
  assert.throws(() => Core.parseSkillPack(wrap(skill)), /permission/i);
});

test("external skills keep source/license and export has no secrets", () => {
  const skill = JSON.parse(JSON.stringify(pack.skills[0]));
  skill.manifest.id = "community-example"; skill.manifest.name = "community-example"; skill.manifest.homepage = "https://example.com";
  skill.manifest.displayName = "Community Example";
  skill.manifest.owner = "Example Maintainer";
  skill.manifest.license = "MIT";
  skill.manifest.source = { type: "external", name: "Example Maintainer", url: "https://example.com/skill", license: "MIT", reviewStatus: "unreviewed" };
  skill.instructions = skill.instructions.replace(/^name:.*$/m, "name: community-example");
  const externalPack = { app: "AgentForge", type: "skill-pack", version: 1, packId: "community", name: "Community", packVersion: "1.0.0", owner: "Example Maintainer", homepage: "https://example.com", license: "MIT", skills: [skill] };
  const state = Core.installSkillPack(Core.emptySkillsState(), externalPack, { replace: true }).state;
  const exported = Core.exportInstalledSkills(state);
  assert.equal(exported.skills[0].manifest.owner, "Example Maintainer");
  assert.doesNotMatch(JSON.stringify(exported), /sk-[A-Za-z0-9]{20,}|api[_-]?key\s*[:=]/i);
});

test("skill prompt uses relevance and intensity limits", () => {
  let state = Core.installSkillPack(Core.emptySkillsState(), pack, { replace: true }).state;
  for (const id of Object.keys(state.installed)) state = Core.setSkillGlobalEnabled(state, id, true);
  const eco = Core.skillPromptForAgent(state, "agent-1", "fix this code bug and run tests", "eco");
  const max = Core.skillPromptForAgent(state, "agent-1", "fix this code bug and run tests", "max");
  assert.ok(eco.skillIds.length >= 1 && (eco.text.match(/## Skill:/g) || []).length <= 2);
  assert.ok(max.skillIds.length >= eco.skillIds.length);
  assert.ok(max.text.length <= 60000);
  assert.match(max.text, /unsafe/i);
});

test("18 provider presets normalize and migrate old providers", () => {
  assert.equal(Core.PROVIDER_PRESETS.length, 18);
  const old = Core.normalizeProvider({ id: "old", name: "Local", type: "ollama", baseUrl: "http://localhost:11434", model: "llama3.1" });
  assert.equal(old.type, "ollama");
  assert.equal(old.adapter, "ollama");
  const preset = Core.normalizeProvider({ id: "p", name: "Provider", type: "openai-compatible", presetId: "anthropic", model: "claude-sonnet-4-5" });
  assert.equal(preset.adapter, "anthropic-messages");
  assert.match(preset.baseUrl, /^https:\/\//);
  assert.equal(Core.normalizeProvider({ type: "evil" }).type, "demo");
});

test("provider requests cover adapter families without leaking keys into body", () => {
  const messages = [{ role: "system", content: "Be accurate." }, { role: "user", content: "Hello" }];
  const tools = [{ type: "function", function: { name: "calculator", description: "Calculate", parameters: { type: "object", properties: { expression: { type: "string" } } } } }];
  const cases = [
    ["openai", "gpt-5", /chat\/completions/],
    ["anthropic", "claude-sonnet-4-5", /messages/],
    ["google-gemini", "gemini-2.5-flash", /generateContent|streamGenerateContent/],
    ["cohere", "command-a-03-2025", /chat/],
    ["ollama", "llama3.1", /api\/chat/],
    ["azure-openai", "gpt-5", /chat\/completions/]
  ];
  for (const [presetId, model, urlPattern] of cases) {
    const provider = Core.normalizeProvider({ id: presetId, name: presetId, type: presetId === "ollama" ? "ollama" : "openai-compatible", presetId, baseUrl: presetId === "ollama" ? "http://localhost:11434" : "https://api.example.com/v1", model, apiKey: "secret-key-123" });
    const request = Core.providerRequest(provider, messages, tools, "balanced", true);
    assert.match(request.url, urlPattern, presetId);
    assert.doesNotMatch(JSON.stringify(request.body), /secret-key-123/, presetId);
  }
  const bedrock = Core.normalizeProvider({ id: "b", name: "Bedrock", type: "openai-compatible", presetId: "aws-bedrock", model: "model" });
  assert.match(Core.providerCapabilities(bedrock).setupRequired, /SigV4|setup/i);
});

test("reasoning fields are sent only for known supported provider/model pairs", () => {
  const messages = [{ role: "user", content: "Think" }];
  const supported = Core.normalizeProvider({ id: "s", name: "S", type: "openai-compatible", presetId: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-5.2", apiKey: "k" });
  assert.equal(Core.providerRequest(supported, messages, [], "max", false).body.reasoning_effort, "xhigh");
  const unknown = Core.normalizeProvider({ id: "u", name: "U", type: "openai-compatible", presetId: "custom-openai", baseUrl: "https://api.example.com/v1", model: "unknown-model", apiKey: "k" });
  const body = Core.providerRequest(unknown, messages, [], "max", false).body;
  assert.equal(body.reasoning_effort, undefined);
  assert.equal(body.reasoning, undefined);
  assert.equal(body.thinking, undefined);
  assert.equal(Core.reasoningPlan(unknown, "max").native, false);
  const anthropic = Core.normalizeProvider({ id: "a", name: "A", type: "openai-compatible", presetId: "anthropic", baseUrl: "https://api.example.com/v1", model: "claude-sonnet-4-5", apiKey: "k" });
  assert.ok(Core.providerRequest(anthropic, messages, [], "deep", false).body.thinking);
  const gemini = Core.normalizeProvider({ id: "g", name: "G", type: "openai-compatible", presetId: "google-gemini", baseUrl: "https://api.example.com/v1beta", model: "gemini-2.5-flash", apiKey: "k" });
  assert.ok(Core.providerRequest(gemini, messages, [], "deep", false).body.generationConfig.thinkingConfig);
});

test("work intensity budgets increase safely and warn on Deep/Max", () => {
  const eco = Core.WORK_INTENSITIES.eco, balanced = Core.WORK_INTENSITIES.balanced, deep = Core.WORK_INTENSITIES.deep, max = Core.WORK_INTENSITIES.max;
  assert.ok(eco.maxTokensCap < balanced.maxTokensCap && balanced.maxTokensCap < deep.maxTokensCap && deep.maxTokensCap < max.maxTokensCap);
  assert.ok(eco.toolRounds < balanced.toolRounds && balanced.toolRounds < deep.toolRounds && deep.toolRounds < max.toolRounds);
  assert.ok(deep.costWarning && max.costWarning);
  assert.equal(Core.normalizeIntensity("evil"), "balanced");
});

test("stream deltas and responses parse across adapters", () => {
  assert.equal(Core.streamEventDelta({ type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } }, "anthropic-messages").content, "Hi");
  assert.equal(Core.streamEventDelta({ candidates: [{ content: { parts: [{ text: "Hi" }] } }] }, "gemini-generate-content").content, "Hi");
  assert.equal(Core.streamEventDelta({ message: { content: "Hi" } }, "ollama").content, "Hi");
  const provider = Core.normalizeProvider({ id: "p", name: "P", type: "openai-compatible", presetId: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-5" });
  assert.equal(Core.parseProviderResponse(provider, { choices: [{ message: { content: "Done" } }] }).content, "Done");
});

test("provider errors classify rate limits and redact secrets", () => {
  const error = Core.providerError(429, { error: { message: "Slow down secret-key-123" } }, { "retry-after": "7" }, "secret-key-123");
  assert.equal(error.kind, "rate-limit");
  assert.equal(error.retryAfterMs, 7000);
  assert.doesNotMatch(error.message, /secret-key-123/);
  assert.equal(Core.providerError(401, {}, {}, "").kind, "auth");
});

test("model discovery requests and parsing are bounded", () => {
  const provider = Core.normalizeProvider({ id: "p", name: "P", type: "openai-compatible", presetId: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-5", apiKey: "k" });
  assert.match(Core.modelDiscoveryRequest(provider).url, /\/models$/);
  assert.deepEqual(Core.parseModelDiscovery(provider, { data: [{ id: "b" }, { id: "a" }, { id: "a" }] }), ["a", "b"]);
  const ollama = Core.normalizeProvider({ id: "o", name: "O", type: "ollama", presetId: "ollama", baseUrl: "http://localhost:11434", model: "llama3.1" });
  assert.match(Core.modelDiscoveryRequest(ollama).url, /api\/tags$/);
});

test("state migration preserves old data and adds skills/intensity", () => {
  const state = Core.normalizeState({
    providers: [{ id: "demo", name: "Demo", type: "demo", model: "demo" }],
    agents: [{ id: "agent", name: "Agent", providerId: "demo", instructions: "Help" }],
    conversations: [{ id: "c", agentId: "agent", messages: [{ role: "user", content: "Keep me" }] }],
    memories: [{ id: "m", text: "Keep memory" }],
    settings: { activeAgentId: "agent", workIntensity: "deep" }
  });
  assert.equal(state.conversations[0].messages[0].content, "Keep me");
  assert.equal(state.memories[0].text, "Keep memory");
  assert.equal(state.settings.workIntensity, "deep");
  assert.deepEqual(Object.keys(state.skills.installed), []);
  assert.equal(state.agents[0].intensity, "inherit");
});

test("Skills/providers/intensity UI is wired, readable, and overflow-safe", () => {
  const app = read("app.js"), css = read("style.css"), html = read("index.html"), sw = read("sw.js");
  for (const pattern of [/renderSkills/, /Import skill pack/, /Review & install/, /Global/, /Agent: inherit/, /Discover models/, /Work intensity/, /Eco|WORK_INTENSITIES/, /providerCapabilities/, /reasoningPlan/]) assert.match(app, pattern);
  assert.match(html, /skills-data\.js/);
  assert.match(sw, /skills-data\.js/);
  assert.match(css, /html\{font-size:16px\}/);
  assert.match(css, /overflow-wrap:anywhere/);
  assert.doesNotMatch(css, /font-size:(?:9|10|11|12)px|font-size:\.(?:7|8)rem/);
  assert.match(css, /min-height:44px/);
  assert.doesNotMatch(app, /\.innerHTML\s*=/);
});

test("glossy dark theme is default, selectable, and persisted by normalization", () => {
  assert.equal(Core.defaultState().settings.theme, "main");
  assert.equal(Core.normalizeState({ settings: { theme: "dark" } }).settings.theme, "main");
  assert.equal(Core.normalizeState({ settings: { theme: "night" } }).settings.theme, "night");
  assert.equal(Core.normalizeState({ settings: { theme: "auto" } }).settings.theme, "auto");
  assert.equal(Core.normalizeState({ settings: { theme: "evil" } }).settings.theme, "main");
  assert.equal(Core.normalizeState({ settings: { theme: "light" } }).settings.theme, "light");
  assert.match(read("app.js"), /Main — glossy black, gold, and red \(default\)[\s\S]*Auto \/ System[\s\S]*Night \/ Dark/);
  assert.match(read("style.css"), /--black:#0b0b0f/);
  assert.match(read("style.css"), /--gold:#d4af37/);
  assert.match(read("style.css"), /--red:#d90429/);
});

test("OpenCode Zen preset uses bare IDs, discovery, and clear free-limit errors", () => {
  const provider = Core.normalizeProvider({ id: "z", name: "Zen", type: "openai-compatible", presetId: "opencode-zen", model: "opencode/deepseek-v4.1-flash-free", apiKey: "k" });
  assert.equal(provider.baseUrl, "https://opencode.ai/zen/v1");
  assert.equal(provider.model, "deepseek-v4.1-flash-free");
  assert.match(Core.modelDiscoveryRequest(provider).url, /\/models$/);
  assert.match(Core.providerRequest(provider, [{ role: "user", content: "Hi" }], [], "max", true).url, /\/chat\/completions$/);
  // 1.2.2: OpenCode Zen reasoning models receive a native effort field.
  assert.equal(Core.reasoningPlan(provider, "max").native, true);
  assert.equal(Core.reasoningPlan(provider, "max").patch.reasoning_effort, "max");
  const error = Core.providerError(429, { error: { type: "FreeUsageLimitError", message: "limit" } }, { "retry-after": "3600" }, "k");
  assert.equal(error.freeUsageLimit, true);
  assert.match(error.message, /Free usage limit/);
  assert.match(error.message, /60 minute/);
});

test("portable SKILL.md, preferences, scopes, and resolveRunPlan intersect safely", () => {
  const md = "---\nname: portable-example\ndescription: Portable example skill.\nlicense: MIT\n---\n\n# Portable Example\n\nFollow the checklist.";
  const pack = Core.parsePortableSkillMarkdown(md, "example.md");
  let state = Core.installSkillPack(Core.emptySkillsState(), pack, { replace: true }).state;
  state = Core.setSkillGlobalEnabled(state, "portable-example", true);
  assert.match(Core.exportPortableSkill(state, "portable-example"), /name: portable-example/);
  state = Core.setSkillPreference(state, "portable-example", "autoInvoke", false);
  state = Core.setSkillPreference(state, "portable-example", "scope", "project");
  const provider = Core.normalizeProvider({ id: "p", name: "P", type: "openai-compatible", presetId: "custom-openai", baseUrl: "https://api.example.com/v1", model: "unknown" });
  assert.deepEqual(Core.resolveRunPlan(state, { id: "agent-1" }, provider, "hello", "deep").skillIds, []);
  assert.deepEqual(Core.resolveRunPlan(state, { id: "agent-1" }, provider, "use portable-example", "deep").skillIds, ["portable-example"]);
  state = Core.setSkillPreference(state, "portable-example", "permissionPolicy", "deny");
  assert.deepEqual(Core.resolveRunPlan(state, { id: "agent-1" }, provider, "hello", "max").skillIds, []);
  const deniedPlan = Core.resolveRunPlan(state, { id: "agent-1" }, provider, "use portable-example", "max");
  assert.deepEqual(deniedPlan.skillIds, ["portable-example"]);
  assert.deepEqual(deniedPlan.permissions, [], "deny policy grants no skill permissions");
  const plan = Core.resolveRunPlan(state, { id: "agent-1" }, provider, "hello", "eco");
  assert.equal(plan.budgets.toolRounds, 2);
  assert.equal(plan.reasoning.native, false);
});

test("animated run states are labeled, lightweight, and cleanup-safe", () => {
  const app = read("app.js"), css = read("style.css");
  for (const state of ["thinking", "connecting", "streaming", "tool", "success", "error", "rate-limit", "offline", "cancelled", "timeout"]) assert.match(app + css, new RegExp(state));
  assert.match(app, /aria-live/);
  assert.match(app, /addEventListener\("offline"/);
  assert.match(app, /addEventListener\("online"/);
  assert.match(css, /@keyframes run-dot/);
  assert.match(css, /prefers-reduced-motion/);
});

test("permission modes are careful, scoped, and auditable", () => {
  assert.equal(Core.defaultState().settings.permissionMode, "ask");
  assert.equal(Core.permissionModeFor({ permissionMode: "plan" }, { permissionMode: "full" }), "plan");
  assert.equal(Core.toolPermissionDecision("plan", { name: "calculator" }).action, "deny");
  assert.equal(Core.toolPermissionDecision("ask", { name: "calculator" }).action, "ask");
  assert.equal(Core.toolPermissionDecision("auto", { name: "search_memory" }).action, "allow");
  assert.equal(Core.toolPermissionDecision("auto", { name: "save_memory" }).action, "ask");
  assert.equal(Core.toolPermissionDecision("full", { name: "save_memory" }).action, "allow");
  assert.equal(Core.toolPermissionDecision("full", { name: "delete_file" }).action, "ask");
  assert.equal(Core.toolPermissionDecision("full", { name: "mcp_tool" }, true).action, "ask");
  assert.match(read("app.js"), /Enable Full Access/);
  assert.match(read("app.js"), /Permission mode/);
});

test("usage dashboard aggregates locally with honest estimates", () => {
  const now = Date.now();
  const usage = Core.aggregateUsage([
    { at: now, provider: "P", model: "M", agent: "A", intensity: "eco", skills: ["coding"], tokens: 100, toolCalls: 1, durationMs: 1000, estimatedCost: 0.01 },
    { at: now - 8 * 86400000, provider: "P", model: "M", agent: "A", intensity: "max", skills: [], tokens: 200, toolCalls: 2, durationMs: 2000, estimatedCost: 0.02 }
  ], now);
  assert.equal(usage.daily.tokens, 100);
  assert.equal(usage.monthly.tokens, 300);
  assert.equal(usage.bySkill.coding.requests, 1);
  assert.match(read("app.js"), /Usage dashboard/);
  assert.match(read("app.js"), /Export usage CSV/);
});

test("MiniMax priorities: metadata SSRF, URL secrets, command risk, untrusted context, icon size", () => {
  assert.equal(Core.validHttpUrl("http://169.254.169.254/latest/meta-data"), "");
  assert.equal(Core.validHttpUrl("https://metadata.google.internal/"), "");
  assert.doesNotMatch(Core.redactCodeSecrets("https://user:p@ss@host/x?api_key=abc123"), /p@ss|abc123/);
  assert.notEqual(Core.commandRisk("cat .env").level, "normal");
  assert.notEqual(Core.commandRisk("ssh user@example.com").level, "normal");
  assert.match(read("app.js"), /untrusted_local_context/);
  assert.match(read("app.js"), /Idempotency key/);
  assert.ok(fs.statSync(path.join(root, "icon.svg")).size < 100000);
  assert.match(read("mobile/android-resources/mipmap-anydpi-v26/ic_launcher.xml"), /adaptive-icon/);
});

test("TokenRouter preset is verified-shape and secret-free", () => {
  const provider = Core.normalizeProvider({ id: "tr", name: "TokenRouter", type: "openai-compatible", presetId: "tokenrouter", model: "z-ai/glm-5.3-flash-free", apiKey: "secret" });
  assert.equal(provider.baseUrl, "https://api.tokenrouter.com/v1");
  assert.match(Core.providerRequest(provider, [{ role: "user", content: "Hi" }], [], "balanced", true).url, /\/chat\/completions$/);
  assert.doesNotMatch(JSON.stringify(Core.providerRequest(provider, [{ role: "user", content: "Hi" }], [], "balanced", true).body), /secret/);
});

test("Gemini official adapter: discovery, streaming shape, tools, effort, errors", () => {
  const provider = Core.normalizeProvider({ id: "g", name: "Gemini", type: "openai-compatible", presetId: "google-gemini", model: "gemini-2.5-flash", apiKey: "secret" });
  assert.equal(provider.baseUrl, "https://generativelanguage.googleapis.com/v1beta");
  const discovery = Core.modelDiscoveryRequest(provider);
  assert.match(discovery.url, /\/models$/);
  assert.equal(discovery.headers["x-goog-api-key"], "secret");
  assert.deepEqual(Core.parseModelDiscovery(provider, { models: [{ name: "models/gemini-2.5-flash" }, { name: "models/gemini-2.5-pro" }] }), ["gemini-2.5-flash", "gemini-2.5-pro"]);
  const tools = [{ type: "function", function: { name: "calculator", description: "Calculate", parameters: { type: "object", properties: { expression: { type: "string" } } } } }];
  const request = Core.providerRequest(provider, [{ role: "user", content: "Hi" }], tools, "deep", true);
  assert.match(request.url, /streamGenerateContent/);
  assert.ok(request.body.tools[0].functionDeclarations);
  assert.ok(request.body.generationConfig.thinkingConfig);
  assert.doesNotMatch(JSON.stringify(request.body), /secret/);
  assert.equal(Core.providerError(429, { error: { message: "quota" } }, { "retry-after": "30" }, "secret").kind, "rate-limit");
  // Gemini 3 tool calls carry a thoughtSignature that must round-trip, or the
  // continuation request is rejected with HTTP 400 (verified live 2026-12-16).
  const parsed = Core.parseProviderResponse(provider, { candidates: [{ content: { parts: [{ functionCall: { id: "call_1", name: "calculator", args: { a: 17, b: 25 } }, thoughtSignature: "sig-abc" }] } }], usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 18, totalTokenCount: 88 } });
  assert.equal(parsed.toolCalls[0].thoughtSignature, "sig-abc");
  assert.equal(parsed.usage.totalTokens, 88);
  const followUp = Core.providerRequest(provider, [
    { role: "user", content: "Add 17 and 25" },
    { role: "assistant", content: "", tool_calls: [{ id: parsed.toolCalls[0].id, type: "function", function: { name: "calculator", arguments: parsed.toolCalls[0].argumentsText }, thoughtSignature: parsed.toolCalls[0].thoughtSignature }] },
    { role: "tool", tool_call_id: parsed.toolCalls[0].id, name: "calculator", content: "42" },
  ], tools, "balanced", false);
  assert.equal(followUp.body.contents[1].parts[0].thoughtSignature, "sig-abc");
  const delta = Core.streamEventDelta({ candidates: [{ content: { parts: [{ functionCall: { name: "calculator", args: {} }, thoughtSignature: "sig-stream" }] } }] }, "gemini-generate-content");
  assert.equal(Core.normalizeToolCalls(Core.mergeToolCallFragments([], delta.fragments))[0].thoughtSignature, "sig-stream");
});
