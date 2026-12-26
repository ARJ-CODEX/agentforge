import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const FetchRuntime = require("../fetch-runtime.js");
const Permission = require("../permission-runtime.js");
const Annotation = require("../annotation.js");
const DesktopMain = require("../desktop/main.js");
const { PortManager } = require("../desktop/ports.js");
const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

function fakeResponse({ status = 200, body = "ok", headers = {} } = {}) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const bytes = new TextEncoder().encode(body);
  return {
    status, ok: status >= 200 && status < 300,
    headers: { get: (key) => map.get(String(key).toLowerCase()) ?? null },
    body: {
      getReader: () => {
        let sent = false;
        return {
          read: async () => sent ? { done: true } : (sent = true, { done: false, value: bytes }),
          cancel: async () => {}
        };
      },
      cancel: async () => {}
    },
    text: async () => body,
    blob: async () => new Blob([bytes])
  };
}

test("fetch contract: text, blob, declared and streamed size caps", async () => {
  const fetchAndRead = FetchRuntime.createFetchAndRead({
    fetchImpl: async () => fakeResponse({ body: "hello" })
  });
  assert.equal((await fetchAndRead("https://example.com", {}, 1000, null, 100)).text, "hello");
  assert.equal((await fetchAndRead("https://example.com", {}, 1000, null, 100, true)).blob.size, 5);
  const declared = FetchRuntime.createFetchAndRead({
    fetchImpl: async () => fakeResponse({ headers: { "content-length": "999" } })
  });
  await assert.rejects(declared("https://example.com", {}, 1000, null, 10), /too large/);
  const streamed = FetchRuntime.createFetchAndRead({
    fetchImpl: async () => fakeResponse({ body: "x".repeat(50) })
  });
  await assert.rejects(streamed("https://example.com", {}, 1000, null, 10), /too large/);
});

test("fetch contract: timeout and external abort", async () => {
  const hanging = FetchRuntime.createFetchAndRead({
    fetchImpl: (url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    })
  });
  await assert.rejects(hanging("https://example.com", {}, 20, null, 100), /timed out/);
  const controller = new AbortController();
  const pending = hanging("https://example.com", {}, 5000, controller.signal, 100);
  controller.abort(new Error("user cancelled"));
  await assert.rejects(pending, /user cancelled/);
});

test("fetch contract: redirects re-validated, credentials stripped cross-origin", async () => {
  const seen = [];
  const fetchAndRead = FetchRuntime.createFetchAndRead({
    validateRedirect: (next) => Core.validHttpUrl(next, false),
    fetchImpl: async (url, options) => {
      seen.push({ url, headers: options.headers || {}, method: options.method });
      if (seen.length === 1) {
        return fakeResponse({ status: 302, headers: { location: "https://other.example/final" } });
      }
      return fakeResponse({ body: "done" });
    }
  });
  const result = await fetchAndRead("https://example.com/start",
    { method: "POST", headers: { Authorization: "Bearer synthetic", "X-Custom": "1" }, body: "{}" },
    1000, null, 100);
  assert.equal(result.text, "done");
  assert.equal(seen[1].method, "GET");
  assert.equal(seen[1].headers.Authorization, undefined);
  assert.equal(seen[1].headers["X-Custom"], undefined); // custom headers stripped cross-origin (1.2.14)

  const blocked = FetchRuntime.createFetchAndRead({
    validateRedirect: (next) => Core.validHttpUrl(next, false),
    fetchImpl: async () => fakeResponse({
      status: 302, headers: { location: "https://169.254.169.254/latest/meta-data" }
    })
  });
  await assert.rejects(blocked("https://example.com", {}, 1000, null, 100), /blocked or private/);
});

test("permission runtime: exact ledger coverage and mode cap", () => {
  const ledger = new Core.ApprovalLedger();
  const decision = { approvals: [
    { action: "read", resource: "/proj/a.js" },
    { action: "mcp", resource: "mcp:srv1:read_file#abc" }
  ]};
  assert.equal(Permission.ledgerHas(ledger, decision), false);
  Permission.ledgerRemember(ledger, decision);
  assert.equal(Permission.ledgerHas(ledger, decision), true);
  assert.equal(Permission.ledgerHas(ledger, { approvals: [
    { action: "read", resource: "/proj/a.js" },
    { action: "mcp", resource: "mcp:srv1:read_file#different" }
  ]}), false);
  assert.equal(Permission.capMode("full", "ask"), "ask");
  assert.equal(Permission.capMode("ask", "full"), "ask");
  assert.equal(Permission.capMode("auto", ""), "auto");
});

test("permission runtime: connection decisions deny/ask/allow matrix", () => {
  const evaluate = (rules, action, resource) => Core.evaluatePermission(rules, action, resource, "ask");
  const readTool = { service: "github", access: "read" };
  const writeTool = { service: "github", access: "write" };
  const base = { callName: "github_list", secretArgs: false, ruleSets: [], evaluate };
  assert.equal(Permission.connectionDecision({ ...base, connectionTool: readTool, mode: "full" }).effect, "allow");
  assert.equal(Permission.connectionDecision({ ...base, connectionTool: readTool, mode: "ask" }).effect, "ask");
  assert.equal(Permission.connectionDecision({ ...base, connectionTool: writeTool, mode: "full" }).effect, "ask");
  assert.equal(Permission.connectionDecision({ ...base, connectionTool: readTool, mode: "plan" }).effect, "deny");
  assert.equal(Permission.connectionDecision({ ...base, connectionTool: readTool, mode: "full",
    ruleSets: [{ action: "read", resource: "*", effect: "deny" }] }).effect, "deny");
  assert.equal(Permission.connectionDecision({ ...base, connectionTool: readTool, mode: "full",
    secretArgs: true }).effect, "ask");
});

test("bridge CORS is allowlist-only, never wildcard", async () => {
  const capture = async (origin) => {
    let headers = null;
    const request = { method: "GET", url: "/v1/status", headers: origin ? { origin } : {},
      socket: { remoteAddress: "127.0.0.1" } };
    const response = { writeHead: (status, value) => { headers = value; }, end: () => {} };
    await DesktopMain.handleBridgeRequest(request, response);
    return headers;
  };
  assert.equal((await capture("https://evil.example"))["Access-Control-Allow-Origin"], undefined);
  assert.equal((await capture(""))["Access-Control-Allow-Origin"], undefined);
  assert.equal((await capture("capacitor://localhost"))["Access-Control-Allow-Origin"], "capacitor://localhost");
  assert.equal(read("desktop/main.js").includes('"Access-Control-Allow-Origin": "*"'), false);
  assert.throws(() => DesktopMain.assertRenderer({ sender: {} }), /Untrusted/);
  const main = read("desktop/main.js");
  for (const channel of ["agentforge-bridge-start", "agentforge-bridge-approve-pairing", "agentforge-bridge-revoke"]) {
    assert.match(main, new RegExp(`ipcMain\\.handle\\("${channel}", guard\\(`), channel);
  }
});

test("gateway token is native-generated; renderer token ignored", async () => {
  const manager = new PortManager({ confirmAction: async () => true, onEvent: () => {} });
  try {
    const result = await manager.startForward({
      scope: "lan", targetPort: 9, listenPort: 0, expiresMinutes: 5,
      token: "renderer-chosen-token-value-123456"
    });
    assert.ok(result.token && result.token.length >= 24);
    assert.notEqual(result.token, "renderer-chosen-token-value-123456");
  } finally {
    await manager.killSwitch();
  }
  const panel = read("ports-panel.js");
  assert.match(panel, /auto-hides in 30 seconds/);
  assert.match(panel, /visibilitychange/);
  assert.match(panel, /tokenVisible\(\)/);
});

test("annotation redaction is strong and PNG metadata is stripped", () => {
  const note = Annotation.redactNote(
    "sk-ant-abcdefgh12345678 eyJabcdefgh.abcdefghij.klmnop " +
    "https://hooks.example.com/services/abc123 -----BEGIN PRIVATE KEY----- xyz");
  assert.doesNotMatch(note, /abcdefgh|eyJ|hooks\.example|PRIVATE KEY----- xyz/);
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", Buffer.alloc(13)),
    chunk("tEXt", Buffer.from("Comment\0secret-note")),
    chunk("eXIf", Buffer.from("gps-data")),
    chunk("IEND", Buffer.alloc(0))
  ]);
  const stripped = Annotation.stripPngMetadata(
    `data:image/png;base64,${png.toString("base64")}`);
  const bytes = Buffer.from(stripped.split(",")[1], "base64");
  assert.equal(bytes.includes("secret-note"), false);
  assert.equal(bytes.includes("gps-data"), false);
  assert.equal(bytes.includes("IHDR"), true);
  assert.equal(bytes.includes("IEND"), true);
});

test("delete-all cleanup steps are isolated", () => {
  const app = read("app.js");
  const start = app.indexOf("Every cleanup step is isolated");
  const block = app.slice(start, start + 3000);
  for (const label of ["connections", "browser", "control", "ports", "approval-ledger"]) {
    assert.ok(block.includes(`step("${label}"`), label);
  }
  assert.equal(app.includes("catch { /* Ignore unavailable storage. */ }\n    logActivity"), false);
});

test("H-A: deny/ask after >100 allows survive app and core normalization", () => {
  const allows = Array.from({ length: 150 }, (_, i) =>
    ({ action: "read", resource: `/proj/file${i}.js`, effect: "allow" }));
  const rules = [...allows, { action: "read", resource: "/proj/file1.js", effect: "deny" }];
  const appRules = Permission.normalizeRules(rules, {
    coreNormalize: (list, cap) => Core.normalizePermissionRules(list, cap),
    makeId: () => "rule-x", str: Core.str
  });
  assert.ok(appRules.some((r) => r.effect === "deny" && r.resource === "/proj/file1.js"));
  assert.equal(Core.evaluatePermission(appRules, "read", "/proj/file1.js", "allow").effect, "deny");
  const coreRules = Core.normalizePermissionRules(rules, 100);
  assert.ok(coreRules.some((r) => r.effect === "deny"));
  const beyond = Core.normalizePermissionRules(
    [...Array.from({ length: 5000 }, (_, i) => ({ action: "read", resource: `/p/${i}`, effect: "allow" })),
     { action: "read", resource: "/p/target", effect: "deny" }], 100);
  assert.equal(Core.evaluatePermission(beyond, "read", "/p/target", "allow").effect, "deny");
});

test("H-B: secret flag preserved by wrapper; secret approvals never share a digest", () => {
  const mapped = Permission.mapCoreDecision(
    { action: "ask", ruleAction: "mcp", resource: "quarterly", secret: true, secretArgs: true,
      approvals: [{ action: "mcp", resource: "mcp:srv:search#abc:secret-1" }] },
    { action: "read", resource: "quarterly", callName: "search", mode: "full", secret: false });
  assert.equal(mapped.secret, true);
  const decide = (key) => Core.permissionDecisionForTool({
    mode: "full", isMcp: true, mcpServerId: "srv", rules: [],
    call: { name: "search", argumentsText: JSON.stringify({ query: "q", apiKey: key }) }
  });
  const a = decide("synthetic-secret-one"); const b = decide("synthetic-secret-two");
  assert.equal(a.action, "ask"); assert.equal(a.secret, true);
  assert.notEqual(a.approvals.at(-1).resource, b.approvals.at(-1).resource);
  assert.notEqual(Core.argsDigest({ blob: "x".repeat(30000) + "A" }),
    Core.argsDigest({ blob: "x".repeat(30000) + "B" }));
});

test("companion approvals: publish, resolve once, secret never published", () => {
  const published = [];
  const registry = Permission.createCompanionApprovals({
    makeId: () => "approval-1", publish: (list) => published.push(list)
  });
  let settled = null;
  const id = registry.register(
    { action: "read · read_file", reason: "Ask mode", secret: false },
    (value, remember) => { settled = [value, remember]; });
  assert.equal(id, "approval-1");
  assert.equal(published.at(-1).length, 1);
  assert.equal(registry.resolve(id, true), true);
  assert.deepEqual(settled, [true, false]);
  assert.equal(registry.resolve(id, true), false);
  assert.equal(registry.register({ action: "x", secret: true }, () => {}), null);
  assert.equal(registry.list().length, 0);
});

test("bridge LAN start requires native approval; localhost does not", async () => {
  const codeHash = "a".repeat(64);
  await assert.rejects(
    DesktopMain.startBridge({ hostMode: "lan", port: 47841, codeHash, scopes: ["status"] }),
    /native approval/);
  await assert.rejects(
    DesktopMain.startBridge({ hostMode: "lan", port: 47841, codeHash, scopes: ["status"] },
      { confirmAction: async () => false }),
    /native approval/);
  const status = await DesktopMain.startBridge(
    { hostMode: "lan", port: 47841, codeHash, scopes: ["status"] },
    { confirmAction: async () => true });
  assert.equal(status.running, true); assert.equal(status.host, "0.0.0.0");
  await DesktopMain.stopBridge();
});
