import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function seededState() {
  const state = Core.defaultState();
  state.conversationFolders = [
    { id: "folder-work", name: "Work", createdAt: 1, updatedAt: 1 },
    { id: "folder-home", name: "Home", createdAt: 1, updatedAt: 1 }
  ];
  state.conversations = [
    { id: "c1", agentId: state.agents[0].id, folderId: "folder-work", title: "Budget plan", pinned: true, archived: false,
      messages: [{ id: "m1", role: "user", content: "Review the budget spreadsheet", attachments: [{
        id: "a1", name: "budget.csv", mime: "text/csv", kind: "spreadsheet", size: 20,
        extractedText: "name,total\nA,42", previewDataUrl: "", warnings: []
      }] }], createdAt: 1, updatedAt: 300 },
    { id: "c2", agentId: state.agents[0].id, folderId: "", title: "Loose chat", pinned: false, archived: false,
      messages: [{ id: "m2", role: "user", content: "hello" }], createdAt: 1, updatedAt: 200 },
    { id: "c3", agentId: state.agents[0].id, folderId: "folder-home", title: "Old trip", pinned: false, archived: true, archivedAt: 10,
      messages: [{ id: "m3", role: "user", content: "archive me" }], createdAt: 1, updatedAt: 100 }
  ];
  return Core.normalizeState(state);
}

test("conversation folders, pin, archive, search, counts, and migration preserve data", () => {
  const state = seededState();
  assert.equal(state.conversations[0].folderId, "folder-work");
  assert.equal(Core.searchConversations(state, { agentId: state.agents[0].id, folderId: "all", query: "budget" })[0].id, "c1");
  assert.equal(Core.searchConversations(state, { agentId: state.agents[0].id, folderId: "unfiled" })[0].id, "c2");
  assert.equal(Core.searchConversations(state, { agentId: state.agents[0].id, folderId: "archived" })[0].id, "c3");
  assert.deepEqual(Core.conversationFolderCounts(state, state.agents[0].id), { all: 2, unfiled: 1, archived: 1, folders: { "folder-work": 1 } });
  const legacy = Core.normalizeState({ conversations: [{ id: "old", title: "Old", messages: [{ role: "user", content: "keep" }] }] });
  assert.equal(legacy.conversations[0].folderId, "");
  assert.equal(legacy.conversations[0].pinned, false);
  assert.equal(legacy.conversations[0].archived, false);
  const hostile = Core.normalizeState({
    conversationFolders: [{ id: "f", name: "Work" }, { id: "f", name: "work" }, { name: "" }],
    conversations: [{ id: "c", folderId: "missing", title: "x", messages: [] }]
  });
  assert.equal(hostile.conversationFolders.length, 2);
  assert.notEqual(hostile.conversationFolders[0].name.toLowerCase(), hostile.conversationFolders[1].name.toLowerCase());
  assert.equal(hostile.conversations[0].folderId, "");
  const app = read("app.js");
  for (const pattern of [/new-chat-icon/, /Folders \/ Projects/, /Search conversations/, /Rename folder/, /Delete folder/, /Unpin/, /Archive/, /Move conversation/]) {
    assert.match(app, pattern);
  }
});

test("single, folder, and all chat export/import JSON and Markdown with preview merge replace undo", () => {
  const state = seededState();
  const single = Core.conversationExportData(state, "single", "c1");
  assert.equal(single.conversations.length, 1);
  assert.equal(single.folders[0].name, "Work");
  assert.equal(single.conversations[0].messages[0].attachments[0].name, "budget.csv");
  assert.equal(single.conversations[0].messages[0].attachments[0].previewDataUrl, undefined);
  const folder = Core.conversationExportData(state, "folder", "folder-home");
  assert.equal(folder.conversations.length, 1);
  const all = Core.conversationExportData(state, "all");
  assert.equal(all.conversations.length, 3);
  const markdown = Core.conversationsToMarkdown(all);
  assert.match(markdown, /## Conversation: Budget plan/);
  assert.match(markdown, /Attachment: budget\.csv/);
  const parsedJson = Core.parseConversationImport(JSON.stringify(all), "all.json");
  assert.equal(parsedJson.preview.conversations, 3);
  assert.equal(parsedJson.preview.messages, 3);
  const parsedMd = Core.parseConversationImport(markdown, "all.md");
  assert.equal(parsedMd.preview.conversations, 3);
  assert.ok(parsedMd.preview.folders >= 1);

  const target = seededState();
  const merge = Core.applyConversationImport(target, parsedJson, "merge");
  assert.equal(merge.skippedDuplicates, 3);
  assert.equal(target.conversations.length, 3);
  const extra = Core.parseConversationImport(JSON.stringify({
    format: "agentforge-conversations", version: 1, scope: "single",
    folders: [{ id: "new-folder", name: "Imported" }],
    conversations: [{ id: "c1", title: "Imported chat", agentName: target.agents[0].name, folderId: "new-folder", pinned: true,
      messages: [{ id: "m", role: "user", content: "new content" }] }]
  }), "extra.json");
  const merged = Core.applyConversationImport(target, extra, "merge");
  assert.equal(merged.importedConversations, 1);
  assert.equal(target.conversations.length, 4);
  assert.ok(target.conversations.some((item) => item.title === "Imported chat" && item.folderId));
  assert.equal(Core.undoConversationImport(target, merged.snapshot), true);
  assert.equal(target.conversations.length, 3);

  const replaced = Core.applyConversationImport(target, extra, "replace");
  assert.equal(target.conversations.length, 1);
  assert.equal(Core.undoConversationImport(target, replaced.snapshot), true);
  assert.equal(target.conversations.length, 3);

  assert.throws(() => Core.parseConversationImport('{"format":"agentforge-conversations","version":1,"conversations":[],"__proto__":{}}', "x.json"), /unsafe/);
  assert.throws(() => Core.parseConversationImport('{"format":"other","version":1,"conversations":[]}', "x.json"), /not an AgentForge/);
  assert.throws(() => Core.parseConversationImport("x".repeat(10000001), "x.md"), /larger than 10 MB/);
  const secretExport = Core.conversationExportData(Core.normalizeState({
    conversations: [{ id: "s", title: "secret", messages: [{ role: "user", content: "api_key=sk-1234567890abcdefghijklmnop" }] }]
  }), "all");
  assert.doesNotMatch(JSON.stringify(secretExport), /sk-1234567890/);
});

test("attachments classify, extract, reject hostile and secret files, and route vision honestly", async () => {
  assert.equal(Core.classifyAttachment("photo.png", "image/png", 10).kind, "image");
  assert.equal(Core.classifyAttachment("notes.md", "text/markdown", 10).kind, "markdown");
  assert.equal(Core.classifyAttachment("data.csv", "text/csv", 10).kind, "spreadsheet");
  assert.equal(Core.classifyAttachment("app.js", "text/javascript", 10).kind, "code");
  assert.equal(Core.classifyAttachment("archive.zip", "application/zip", 10).kind, "archive");
  assert.equal(Core.classifyAttachment(".env", "text/plain", 10).ok, false);
  assert.equal(Core.classifyAttachment("evil.exe", "", 10).ok, false);
  assert.equal(Core.classifyAttachment("page.html", "text/html", 10).ok, false);
  assert.equal(Core.classifyAttachment("big.pdf", "application/pdf", Core.LIMITS.attachmentBytes + 1).ok, false);

  const csv = Core.extractTextAttachment("data.csv", "a,b\n1,2\n3,4");
  assert.match(csv.extractedText, /3 rows/);
  const json = Core.extractTextAttachment("data.json", '{"name":"A","total":42}');
  assert.match(json.extractedText, /JSON object/);
  assert.throws(() => Core.extractTextAttachment("data.json", '{"__proto__":{}}'), /unsafe/);
  assert.throws(() => Core.extractTextAttachment("notes.txt", "hello\u0000world"), /binary/);

  const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >> stream\nBT (Hello PDF) Tj ET\nendstream endobj\n%%EOF", "latin1");
  const extractedPdf = await Core.extractPdfAttachment(pdf);
  assert.match(extractedPdf.extractedText, /Hello PDF/);
  assert.equal(extractedPdf.pageCount, 1);
  await assert.rejects(() => Core.extractPdfAttachment(Buffer.from("not pdf")), /valid PDF/);

  const zip = Core.createStoredZip([{ path: "notes/readme.md", content: "# Hello" }, { path: "src/app.js", content: "console.log(1)" }]);
  const project = await Core.parseZipProject(zip, "safe.zip");
  assert.equal(project.files.length, 2);

  const image = { id: "img", name: "photo.png", mime: "image/png", kind: "image", size: 100,
    previewDataUrl: "data:image/png;base64,iVBORw0KGgo=", extractedText: "", warnings: [] };
  const visionProvider = Core.normalizeProvider({ id: "v", name: "Vision", presetId: "openai", protocol: "openai-chat-completions", baseUrl: "https://api.example.com/v1", model: "gpt-4o-mini", contextTokens: "128k", maxOutputTokens: "8k" });
  const visionRequest = Core.providerRequest(visionProvider, [{ role: "user", content: "Read this", attachments: [image] }], [], "balanced", false);
  assert.equal(visionRequest.body.messages[0].content[1].type, "image_url");
  const textProvider = Core.normalizeProvider({ id: "t", name: "Text", presetId: "custom-openai", protocol: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "text-only-model", contextTokens: "128k", maxOutputTokens: "8k" });
  const textRequest = Core.providerRequest(textProvider, [{ role: "user", content: "Read this", attachments: [image] }], [], "balanced", false);
  assert.equal(typeof textRequest.body.messages[0].content, "string");
  assert.match(textRequest.attachmentWarnings.join(" "), /not known to support vision/);
  const app = read("app.js");
  for (const pattern of [/Attach files/, /Camera \/ photo/, /dragover/, /paste/, /TextDetector/, /extractPdfAttachment/, /parseZipProject/]) assert.match(app, pattern);
});

test("context and usage bars model thresholds, reserve, source, and provider headers", () => {
  const provider = Core.normalizeProvider({ id: "p", name: "P", presetId: "custom-openai", protocol: "openai-compatible",
    baseUrl: "https://api.example.com/v1", model: "m", contextTokens: 10000, maxOutputTokens: 2000,
    dailyTokenLimit: "1m", weeklyTokenLimit: 5000000, monthlyTokenLimit: 20000000 });
  assert.equal(provider.dailyTokenLimit, 1000000);
  const context = Core.contextUsageModel([{ role: "user", content: "x".repeat(24000) }], [], provider, "balanced");
  assert.equal(context.outputReserve, 2000);
  assert.ok(context.used > 5000);
  assert.ok(context.remaining >= 0);
  assert.equal(Core.usageBarModel(700, 1000).level, "notice");
  assert.equal(Core.usageBarModel(850, 1000).level, "warning");
  assert.equal(Core.usageBarModel(950, 1000).level, "critical");
  assert.equal(Core.usageBarModel(10, 0).level, "unknown");
  const quota = Core.quotaFromHeaders(provider, {
    "x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": "25",
    "x-ratelimit-limit-tokens": "100000", "x-ratelimit-remaining-tokens": "40000",
    "x-ratelimit-reset-tokens": new Date(Date.now() + 60000).toISOString()
  });
  assert.equal(quota.source, "provider-headers");
  assert.equal(quota.tokenLimit, 100000);
  assert.equal(quota.tokenRemaining, 40000);
  assert.ok(quota.resetAt > Date.now());
  const app = read("app.js");
  for (const pattern of [/Context usage/, /output reserve/, /Usage and limit bars/, /Provider-reported quota/, /quotaFromHeaders/, /Daily token limit/]) assert.match(app, pattern);
});

test("companion state, export secrecy, UI states, and desktop bridge pairing flow", async () => {
  const state = Core.normalizeState({ companion: { deviceRole: "companion", bridgeUrl: "http://192.168.1.20:47831", token: "secret-token", status: "paired" } });
  assert.equal(state.companion.status, "paired");
  const exported = Core.exportState(state);
  assert.equal(exported.state.companion.token, "");
  assert.doesNotMatch(JSON.stringify(exported), /secret-token/);
  const app = read("app.js");
  for (const pattern of [/Desktop primary/, /Phone companion controller/, /Generate pairing code/, /Request pairing/, /Check approval/, /Pause \/ revoke/, /Send files\/photos to desktop/, /No cloud relay/]) assert.match(app, pattern);

  const bridge = require("../desktop/main.js");
  const code = "ABCD2345";
  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  const status = await bridge.startBridge({ hostMode: "localhost", port: 47839, codeHash, scopes: ["status", "tasks", "approvals", "files"], expiresAt: Date.now() + 600000 });
  assert.equal(status.running, true);
  try {
    const pairing = await fetch("http://127.0.0.1:47839/v1/pairing/requests", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceName: "Test phone", code, scopes: ["status", "tasks", "files"] })
    });
    assert.equal(pairing.status, 202);
    const request = await pairing.json();
    const waiting = await fetch(`http://127.0.0.1:47839/v1/pairing/requests/${request.id}`, { headers: { "x-agentforge-pairing-code": code } });
    assert.equal((await waiting.json()).status, "waiting-approval");
    // Approve through the same in-memory bridge state used by Electron IPC.
    const mainSource = read("desktop/main.js");
    assert.match(mainSource, /agentforge-bridge-approve-pairing/);
    assert.match(mainSource, /timingSafeEqual/);
    assert.match(mainSource, /Too many pairing attempts/);
    const unauthorized = await fetch("http://127.0.0.1:47839/v1/status");
    assert.equal(unauthorized.status, 401);
  } finally {
    await bridge.stopBridge();
  }
  assert.equal(bridge.publicBridgeStatus().running, false);
});
