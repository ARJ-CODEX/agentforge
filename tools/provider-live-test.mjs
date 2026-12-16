#!/usr/bin/env node
/* Multi-provider live test harness by A.R.J.
   Config file stays outside the repository and contains provider entries:
   [{ "name": "...", "presetId": "opencode-zen", "baseUrl": "https://...",
      "model": "bare-model-id", "apiKeyEnv": "PROVIDER_KEY_ENV", "free": true }]
   Keys are read from environment variables only and never printed.
   Free providers run first. Each test uses a tiny prompt and Eco budgets. */
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const configPath = process.argv[2];
if (!configPath) { console.error("Usage: node tools/provider-live-test.mjs /path/outside/repo/providers.json"); process.exit(2); }
const providers = JSON.parse(fs.readFileSync(configPath, "utf8")).sort((a, b) => Number(b.free === true) - Number(a.free === true));
async function request(provider, messages, tools, intensity, stream, signal) {
  const req = Core.providerRequest(provider, messages, tools, intensity, stream);
  const response = await fetch(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal });
  const text = await response.text();
  if (!response.ok) {
    let data = {}; try { data = JSON.parse(text); } catch {}
    const headers = {}; response.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    throw Core.providerError(response.status, data, headers, provider.apiKey);
  }
  return stream ? text.slice(0, 200) : Core.parseProviderResponse(provider, JSON.parse(text)).content.slice(0, 200);
}
for (const entry of providers) {
  const provider = Core.normalizeProvider({ ...entry, type: entry.presetId === "ollama" ? "ollama" : "openai-compatible", apiKey: process.env[entry.apiKeyEnv] || "" });
  const label = `${provider.name} · ${provider.model}`;
  try {
    const discovery = Core.modelDiscoveryRequest(provider);
    if (discovery) {
      const res = await fetch(discovery.url, { headers: discovery.headers });
      console.log(`${label} discovery HTTP ${res.status}`);
    }
    for (const intensity of ["eco", "balanced", "deep", "max"]) {
      const plan = Core.resolveRunPlan(Core.emptySkillsState(), { id: "live-test" }, provider, "Reply with OK.", intensity);
      console.log(`${label} ${intensity} nativeReasoning=${plan.reasoning.native} toolRounds=${plan.budgets.toolRounds}`);
    }
    const controller = new AbortController();
    const chat = await request(provider, [{ role: "user", content: "Reply with exactly: OK" }], [], "eco", false, controller.signal);
    console.log(`${label} chat ok: ${chat}`);
    const streamed = await request(provider, [{ role: "user", content: "Reply with exactly: OK" }], [], "eco", true, controller.signal);
    console.log(`${label} stream bytes sample: ${streamed.length}`);
    const tools = Core.builtinToolDefinitions ? Core.builtinToolDefinitions() : [];
    if (tools.length) console.log(`${label} tool definitions prepared: ${tools.length} (approval required in app)`);
  } catch (error) {
    console.log(`${label} error kind=${error.kind || "unknown"} status=${error.status || ""} retryAfter=${error.retryAfterSeconds || ""} message=${String(error.message).slice(0, 300)}`);
  }
}
