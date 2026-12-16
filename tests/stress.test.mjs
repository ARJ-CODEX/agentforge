import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");

test("stress: large prompt library search stays bounded", () => {
  const prompts = Array.from({ length: 5000 }, (_, i) => Core.normalizePrompt({ id: `p${i}`, title: `Prompt ${i} coding`, body: "x".repeat(500), tags: ["code"] }));
  const started = Date.now();
  const found = prompts.filter((p) => `${p.title} ${p.tags.join(" ")}`.toLowerCase().includes("coding"));
  assert.equal(found.length, 5000);
  assert.ok(Date.now() - started < 20000);
});

test("stress: large code project normalization and search", () => {
  const files = Array.from({ length: 300 }, (_, i) => ({ path: `src/file-${i}.js`, content: `export const value${i} = ${i};\n`.repeat(50) }));
  const project = Core.normalizeCodeProject({ id: "big", name: "Big", files });
  assert.ok(project.files.length <= 300);
  const results = Core.codeSearch(project, "value299", {});
  assert.ok(results.length >= 1);
});

test("stress: provider stream parser handles many split chunks", () => {
  let events = 0;
  const parser = Core.createSseParser(() => { events++; });
  const chunk = 'data: {"choices":[{"delta":{"content":"x"}}]}\n\n';
  for (let i = 0; i < 20000; i++) { parser.push(chunk.slice(0, 17)); parser.push(chunk.slice(17)); }
  assert.equal(events, 20000);
});

test("stress: large history, media metadata, and skills catalog normalize", () => {
  const state = Core.normalizeState({
    conversations: Array.from({ length: 200 }, (_, i) => ({ id: `c${i}`, agentId: "a", messages: Array.from({ length: 100 }, (_, j) => ({ role: "user", content: `m${j}` })) })),
    agents: [{ id: "a", name: "Agent", providerId: "demo" }],
    providers: [{ id: "demo", name: "Demo", type: "demo", model: "demo" }]
  });
  assert.ok(state.conversations.length <= Core.LIMITS.conversations);
  assert.equal(Core.skillCatalogView(Core.FIRST_PARTY_SKILL_CATALOG, Core.emptySkillsState(), "a", "", "", "a").length >= 1, true);
});
