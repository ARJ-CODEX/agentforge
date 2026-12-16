import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const C = require("../connections.js");
const Browser = require("../browser-panel.js");
const Annotation = require("../annotation.js");
const { classify, policyDecision } = require("../desktop/control.js");
const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
const call = (name, args) => ({ name, argumentsText: JSON.stringify(args || {}) });
const decide = (input) => Core.permissionDecisionForTool(input).action;

function storage(failWrites = false) {
  const map = new Map();
  return {
    map,
    getItem: (key) => map.get(key) || null,
    setItem: (key, value) => { if (failWrites) throw new Error("quota"); map.set(key, String(value)); },
    removeItem: (key) => map.delete(key)
  };
}
function response(data, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] || null },
    body: null,
    text: async () => typeof data === "string" ? data : JSON.stringify(data)
  };
}
function connectionSetup(fetchImpl) {
  const persistent = storage(), session = storage();
  const store = new C.ConnectionStore({ persistent, session });
  return { persistent, session, store, client: new C.ConnectionClient(store, { fetch: fetchImpl, timeoutMs: 1000 }) };
}

test("P0 quota provider is explicit and optional (behavioral)", () => {
  const headers = { get: (name) => ({ "x-ratelimit-limit": "100", "x-ratelimit-remaining": "42" })[name.toLowerCase()] || null };
  const quota = Core.quotaFromHeaders({ id: "synthetic", name: "Synthetic", model: "m" }, headers);
  assert.equal(quota.requestLimit, 100);
  assert.equal(quota.requestRemaining, 42);
  assert.equal(Core.quotaFromHeaders(null, headers), null);
  const app = read("app.js");
  assert.ok(app.includes("quotaProvider = null"));
  assert.equal(app.includes("quotaFromHeaders(provider,"), false);
});

test("P0 read * cannot authorize multi-action, MCP, network, edit, shell, or control tools", () => {
  const rules = [{ action: "read", resource: "*", effect: "allow" }];
  assert.equal(decide({ mode: "full", rules, workspaceRoots: ["/proj"], call: call("read_file", { path: "/proj/a.js" }) }), "allow");
  assert.equal(decide({ mode: "full", rules, isMcp: true, workspaceRoots: ["/proj"], call: call("read_file", { path: "/proj/a.js" }) }), "ask");
  assert.equal(decide({ mode: "auto", rules, call: call("fetch_url", { url: "https://example.com" }) }), "ask");
  assert.equal(decide({ mode: "auto", rules, workspaceRoots: ["/proj"], call: call("write_file", { path: "/proj/a.js", content: "x" }) }), "ask");
  assert.equal(decide({ mode: "auto", rules, call: call("run_command", { command: "git status" }) }), "ask");
  assert.equal(decide({ mode: "auto", rules, call: call("browser_control", { action: "navigate", url: "https://example.com" }) }), "ask");
  assert.equal(decide({ mode: "full", rules, call: call("browser_control", { action: "inspect" }) }), "ask");
  assert.equal(decide({ mode: "auto", rules, call: call("github_delete_release", { owner: "ARJ-CODEX", repo: "agentforge", release_id: 1 }) }), "ask");
});

test("saved and one-time approvals must cover every extracted action", () => {
  const ledger = new Core.ApprovalLedger();
  ledger.approveAlways("read", "/proj/a.js");
  assert.equal(decide({ mode: "ask", ledger, isMcp: true, workspaceRoots: ["/proj"], call: call("read_file", { path: "/proj/a.js" }) }), "ask");
  ledger.approveOnce("read", "/proj/b.js");
  assert.equal(decide({ mode: "ask", ledger, isMcp: true, workspaceRoots: ["/proj"], call: call("read_file", { path: "/proj/b.js" }) }), "ask");
  assert.equal(ledger.hasOnce("read", "/proj/b.js"), true, "partial approval must not be consumed");
});

test("secret-like non-resource arguments always ask and never auto-approve", () => {
  const rules = [{ action: "*", resource: "*", effect: "allow" }];
  for (const mode of ["ask", "auto", "full"]) {
    const result = Core.permissionDecisionForTool({
      mode, rules, workspaceRoots: ["/proj"],
      call: call("read_file", { path: "/proj/a.js", headers: { Authorization: "Bearer synthetic-secret-value" } })
    });
    assert.equal(result.action, "ask", mode);
    assert.equal(result.secret, true, mode);
    assert.equal(result.secretArgs, true, mode);
  }
  assert.equal(decide({ mode: "full", rules, call: call("search_memory", { query: "token=synthetic-secret-value" }) }), "ask");
  assert.equal(decide({ mode: "auto", rules, call: call("fetch_url", { url: "https://example.com/?api_key=synthetic-secret" }) }), "ask");
});

test("encoded, traversal, Windows, and ADS secret paths stay denied under read *", () => {
  const rules = [{ action: "read", resource: "*", effect: "allow" }];
  for (const path of ["/proj/%2eenv", "/proj/%252eenv", "/proj/src/../.env", "C:\\proj\\.env.", "/proj/.ssh/id_rsa:ads", "/proj/.aws/credentials"]) {
    assert.equal(decide({ mode: "full", rules, workspaceRoots: ["/proj", "C:/proj"], call: call("read_file", { path }) }), "deny", path);
  }
});

test("redaction covers query, headers, cookies, auth, code, and annotation notes", () => {
  const samples = [
    "https://example.com/cb?code=synthetic-code&state=ok",
    "https://example.com/?refresh_token=synthetic-refresh",
    "Cookie: session=synthetic-cookie",
    "Set-Cookie: auth=synthetic-auth",
    "x-auth-token: synthetic-header",
    "Authorization: Basic c3ludGhldGlj",
    "api_key=\"synthetic-key\""
  ];
  for (const sample of samples) {
    const out = Core.redactCodeSecrets(sample);
    assert.doesNotMatch(out, /synthetic-(code|refresh|cookie|auth|header|key)|c3ludGhldGlj/, sample);
  }
  assert.equal(Annotation.redactNote("token=synthetic-note"), "token=[redacted]");
  assert.doesNotMatch(Browser.redactUrl("https://example.com/?token=synthetic-url"), /synthetic-url/);
});

test("export and prompt export deep-redact strings; import clears companion credentials", () => {
  const state = Core.defaultState();
  state.conversations = [{
    id: "conversation-1", title: "token=synthetic-title", agentId: state.agents[0].id,
    messages: [{ id: "message-1", role: "user", content: "Authorization: Bearer synthetic-message-secret", createdAt: 1 }],
    createdAt: 1, updatedAt: 1
  }];
  state.memories = [{ id: "memory-1", title: "Memory", text: "password=synthetic-memory", createdAt: 1, updatedAt: 1 }];
  state.prompts = [{ id: "prompt-1", title: "Prompt", body: "api_key=synthetic-prompt", tags: ["token=synthetic-tag"], category: "General", createdAt: 1, updatedAt: 1 }];
  state.companion = { ...state.companion, token: "synthetic-companion", status: "paired", requests: [{ id: "r1", deviceName: "Phone", scopes: ["status"], status: "pending", createdAt: 1, expiresAt: 2 }], approvals: [] };
  const exported = JSON.stringify(Core.exportState(state));
  assert.doesNotMatch(exported, /synthetic-(title|message-secret|memory|prompt|tag|companion)/);
  const promptExport = JSON.stringify(Core.exportPrompts(state.prompts));
  assert.doesNotMatch(promptExport, /synthetic-(prompt|tag)/);
  const imported = Core.parseImport(JSON.stringify({ app: "AgentForge", version: 1, state }));
  assert.equal(imported.companion.token, "");
  assert.equal(imported.companion.status, "not-paired");
  assert.deepEqual(imported.companion.requests, []);
});

test("connection execution is gated by verified status", async () => {
  let calls = 0;
  const { store, client } = connectionSetup(async () => { calls++; return response({ ok: true }); });
  for (const status of ["setup-required", "error", "disconnected"]) {
    store.set("github", { token: "g".repeat(30), status, policy: { read: true, write: true, deploy: true, destructive: true } });
    await assert.rejects(() => client.execute("github_delete_release", { owner: "ARJ-CODEX", repo: "agentforge", release_id: 7 }), /not verified/);
  }
  assert.equal(calls, 0);
});

test("required numeric connection IDs are validated before network", async () => {
  let calls = 0;
  const { store, client } = connectionSetup(async () => { calls++; return response({ ok: true }); });
  store.set("github", { token: "g".repeat(30), status: "connected", policy: { read: true, write: true, deploy: true, destructive: true } });
  for (const bad of [undefined, null, "", "abc", 0, -5, 1.9, NaN, Infinity, {}]) {
    await assert.rejects(() => client.execute("github_delete_release", { owner: "ARJ-CODEX", repo: "agentforge", release_id: bad }), /positive integer/);
    await assert.rejects(() => client.execute("github_cancel_actions_run", { owner: "ARJ-CODEX", repo: "agentforge", run_id: bad }), /positive integer/);
    await assert.rejects(() => client.execute("github_get_issue", { owner: "ARJ-CODEX", repo: "agentforge", number: bad }), /positive integer/);
  }
  assert.equal(calls, 0);
  await client.execute("github_delete_release", { owner: "ARJ-CODEX", repo: "agentforge", release_id: "7" });
  assert.equal(calls, 1);
});

test("connection string IDs reject dot-only, traversal, and silent truncation", async () => {
  let calls = 0;
  const { store, client } = connectionSetup(async () => { calls++; return response({ success: true, result: [] }); });
  store.set("github", { token: "g".repeat(30), status: "connected" });
  store.set("cloudflare", { token: "c".repeat(40), status: "connected", accountId: "acct1" });
  await assert.rejects(() => client.execute("github_get_repository", { owner: "...", repo: "agentforge" }), /Invalid owner/);
  await assert.rejects(() => client.execute("github_get_repository", { owner: "ARJ-CODEX", repo: "x".repeat(250) }), /Invalid repository/);
  await assert.rejects(() => client.execute("cloudflare_list_zones", { account_id: "../evil" }), /Invalid Cloudflare account ID/);
  assert.equal(calls, 0);
});

test("Cloudflare verify fails closed for inactive token, no accounts, and foreign account", async () => {
  const scenarios = [
    { status: "disabled", accounts: [{ id: "acct1", name: "Main" }], entered: "" },
    { status: "active", accounts: [], entered: "" },
    { status: "active", accounts: [{ id: "acct1", name: "Main" }], entered: "foreign" }
  ];
  for (const scenario of scenarios) {
    const { store, client } = connectionSetup(async (url) => url.endsWith("/user/tokens/verify")
      ? response({ success: true, result: { status: scenario.status } })
      : response({ success: true, result: scenario.accounts }));
    store.set("cloudflare", { token: "c".repeat(40), status: "setup-required", accountId: scenario.entered });
    await assert.rejects(() => client.verify("cloudflare"));
    assert.equal(store.get("cloudflare").status, "error");
  }
});

test("malformed provider success and missing Cloudflare envelope fail closed", async () => {
  const github = connectionSetup(async () => response("not-json"));
  github.store.set("github", { token: "g".repeat(30), status: "connected" });
  await assert.rejects(() => github.client.execute("github_list_repositories", {}), /invalid JSON/);
  const cloudflare = connectionSetup(async () => response({ result: [] }));
  cloudflare.store.set("cloudflare", { token: "c".repeat(40), status: "connected", accountId: "acct1" });
  await assert.rejects(() => cloudflare.client.execute("cloudflare_list_zones", {}));
});

test("connection redaction and summarize cover non-GitHub secret fields", () => {
  const secret = "synthetic-cloudflare-secret";
  const summary = C.summarize({ api_key: secret, code: secret, verifier: secret, auth: secret, credential: secret, cookie: secret, session: secret, tokenStatus: "active", nested: { value: `token=${secret}` } });
  assert.doesNotMatch(JSON.stringify(summary), new RegExp(secret));
  assert.equal(summary.tokenStatus, "active");
  const { persistent, store } = connectionSetup(async () => response({}));
  store.audit({ service: "cloudflare", action: "test", access: "read", resource: `https://example.com/?token=${secret}`, result: "error", detail: `api_key=${secret}` });
  assert.doesNotMatch(persistent.map.get(C.AUDIT_KEY), new RegExp(secret));
});

test("disconnect, reset, migration cleanup, and save failures do not resurrect credentials", () => {
  const persistent = storage(), session = storage();
  const store = new C.ConnectionStore({ persistent, session });
  store.set("github", { token: "synthetic-token", status: "connected", persistence: "persistent" });
  store.set("cloudflare", { token: "synthetic-cf", status: "connected", persistence: "session" });
  store.audit({ service: "github", action: "x", access: "read", resource: "r", result: "success" });
  store.resetAll();
  assert.equal(persistent.map.has(C.STORAGE_KEY), false);
  assert.equal(session.map.has(C.SESSION_KEY), false);
  assert.equal(persistent.map.has(C.AUDIT_KEY), false);
  assert.equal(store.get("github").token, "");

  const failingPersistent = storage(true), failingSession = storage(true);
  const failing = new C.ConnectionStore({ persistent: failingPersistent, session: failingSession });
  failing.data.github = C.normalizeConnection("github", { token: "synthetic-token", status: "connected" });
  assert.throws(() => failing.disconnect("github"), /Disconnect failed/);
  assert.equal(failing.get("github").token, "synthetic-token", "failed disconnect must not falsely report local removal");
  assert.throws(() => failing.set("github", { token: "replacement", status: "connected" }), /storage/);
  assert.equal(failing.get("github").token, "synthetic-token", "failed save rolls back in-memory credential");
});

test("OAuth helpers validate state/PKCE inputs, device URL, and poll status", async () => {
  let calls = 0;
  const evil = connectionSetup(async () => { calls++; return response({ device_code: "d", user_code: "ABCD", verification_uri: "https://evil.example/device", expires_in: 900, interval: 5 }); });
  await assert.rejects(() => evil.client.githubDeviceStart("client-id", ["read:user"]), /untrusted/);
  const poll = connectionSetup(async () => response({ access_token: "synthetic-token" }, 400));
  await assert.rejects(() => poll.client.githubDevicePoll("client-id", "device-code"), /authorization failed/);
  assert.throws(() => evil.client.cloudflareOAuthUrl("cid", "https://example.com/cb", [], "", ""), /required/);
  assert.throws(() => evil.client.cloudflareOAuthUrl("cid", "http://example.com/cb", [], "s".repeat(64), "c".repeat(43)), /HTTPS/);
  await assert.rejects(() => evil.client.cloudflareOAuthExchange("cid", "https://example.com/cb", "", ""), /incomplete/);
  assert.equal(calls, 1, "invalid OAuth exchange must not reach network");
  const ui = read("connections-ui.js");
  for (const text of ["sameSecret(stateFromCallback, saved.state)", "10 * 60 * 1000",
    'sessionStorage.removeItem("agentforge.cloudflare.oauth")', "resetAll"]) {
    assert.ok(ui.includes(text), text);
  }
});

test("agent navigate and inspect require approval in Auto and Full; corrupt control mode denies", () => {
  for (const mode of ["auto", "full"]) {
    const session = { enabled: true, killed: false, mode };
    assert.equal(policyDecision(session, classify("browser", "navigate", { url: "https://example.com" }), false).effect, "ask", mode);
    assert.equal(policyDecision(session, classify("browser", "inspect"), false).effect, "ask", mode);
  }
  assert.equal(policyDecision({ enabled: true, killed: false, mode: "corrupt" }, classify("browser", "tabs"), true).effect, "deny");
  const panel = read("control-panel.js");
  assert.ok(panel.includes("Control status could not be confirmed; control is disabled (fail-closed)"));
  assert.ok(panel.includes("native main-process"));
  assert.equal(panel.includes("approved: true"), false);
  assert.equal(panel.includes("Keep last known state"), false);
  assert.ok(read("desktop/main.js").includes("dialog.showMessageBox"));
  const browser = read("browser-panel.js");
  assert.ok(browser.includes('event.type === "popup"') && browser.includes('source: "agent"'));
  assert.ok(browser.includes("resetAll"));
});

test("app permission and delete-all paths fail closed and clear connection/browser secrets", () => {
  const app = read("app.js");
  assert.match(app, /Permission engine unavailable; tool call denied \(fail-closed\)/);
  assert.doesNotMatch(app, /const base = Core\.toolPermissionDecision\(mode, call/);
  assert.match(app, /clearSecrets: true/);
  assert.match(app, /AgentForgeConnectionsUI\.resetAll/);
  assert.match(app, /agentforge\.connections\.v1/);
  assert.match(app, /agentforge\.connections\.session\.v1/);
  assert.match(app, /agentforge\.cloudflare\.oauth/);
  assert.match(app, /AgentForgeBrowser\.resetAll/);
  assert.match(app, /decision\.secret \? \[\]/);
});


test("renderer approval flag is ignored; native confirmation is required", async () => {
  const { createControlService } = require("../desktop/control.js");
  const view = { webContents: { getURL: () => "https://example.com/", getTitle: () => "Example", loadURL: async () => {} } };
  const noNative = createControlService({ platform: "linux", env: { DISPLAY: ":0" }, getBrowserView: () => view, listBrowserTabs: () => [] });
  noNative.configure({ enabled: true, mode: "full", roots: [] });
  await assert.rejects(
    noNative.execute({ scope: "browser", action: "navigate", args: { url: "https://example.com" }, approved: true }),
    /Native control approval is unavailable/);
  let confirmations = 0;
  const withNative = createControlService({
    platform: "linux", env: { DISPLAY: ":0" }, getBrowserView: () => view, listBrowserTabs: () => [],
    confirmAction: async () => { confirmations++; return false; }
  });
  withNative.configure({ enabled: true, mode: "full", roots: [] });
  await assert.rejects(
    withNative.execute({ scope: "browser", action: "inspect", approved: true }),
    /denied by user/);
  assert.equal(confirmations, 1);
});

test("indicator or shortcut failure leaves control disabled", () => {
  const { createControlService } = require("../desktop/control.js");
  const indicatorFail = createControlService({
    platform: "linux", env: { DISPLAY: ":0" },
    onIndicator: (status) => { if (status.enabled) throw new Error("indicator failed"); }
  });
  assert.throws(() => indicatorFail.configure({ enabled: true, mode: "ask", roots: [] }), /indicator failed/);
  assert.equal(indicatorFail.status().enabled, false);
  const shortcutFail = createControlService({
    platform: "linux", env: { DISPLAY: ":0" },
    globalShortcut: { register: () => false, unregister: () => {} }
  });
  assert.throws(() => shortcutFail.configure({ enabled: true, mode: "ask", roots: [] }), /Emergency-stop shortcut/);
  assert.equal(shortcutFail.status().enabled, false);
});

test("shell glob/quote secret paths, env dump, network secret, and case variants are denied or asked", () => {
  for (const command of ["cat .env*", "cat .en?", "cat .e''nv", "cat .e\\nv"]) {
    const decision = Core.permissionDecisionForTool({
      mode: "full",
      rules: [{ action: "shell", resource: "*", effect: "allow" }],
      call: { name: "run_command", arguments: { command } }
    });
    assert.equal(decision.action, "deny", command);
  }
  for (const command of ["env", "printenv", "set", "export -p"]) {
    const decision = Core.permissionDecisionForTool({
      mode: "full", rules: [],
      call: { name: "run_command", arguments: { command } }
    });
    assert.equal(decision.action, "ask", command);
  }
  const network = Core.permissionDecisionForTool({
    mode: "full",
    rules: [{ action: "network", resource: "*", effect: "allow" }],
    call: { name: "fetch_url", arguments: { url: "file:///proj/.env" } }
  });
  assert.equal(network.action, "deny");
  assert.equal(Core.evaluatePermission(
    [{ action: "read", resource: "*", effect: "allow" }], "READ", "/proj/.env").effect, "deny");
  assert.equal(Core.evaluatePermission(
    [{ action: "read", resource: "*", effect: "allow" }], "network", "/proj/.env").effect, "deny");
});

test("malformed deny rules fail closed and omitted-resource allow becomes ask", () => {
  assert.equal(Core.evaluatePermission(
    [{ action: "read", resource: "/proj/*", effect: "denny" }], "read", "/proj/file.txt", "allow").effect, "deny");
  assert.deepEqual(Core.normalizePermissionRule({ action: "read", effect: "allow" }),
    { action: "read", resource: "*", effect: "ask" });
  const ledger = new Core.ApprovalLedger();
  assert.equal(ledger.approveAlways("read", "*"), null);
  assert.deepEqual(ledger.savedRules(), []);
});

test("expanded redaction covers suffix keys, cookies, sig, webhooks, and unterminated PEM", () => {
  const samples = [
    "aws_secret_access_key=FAKEVALUE123456",
    "secret_key=FAKEVALUE123456",
    "api key = FAKEVALUE123456",
    "pwd=FAKEVALUE123456",
    "Cookie: a=one; b=FAKEVALUE123456",
    "https://example.com/cb?sig=FAKEVALUE123456",
    "Bearer FAKEVALUE12",
    "Basic RkFLRVZBTFVFMTIz",
    "ya29.FAKEVALUE1234567890",
    "https://hooks.slack.com/services/T000/B000/FAKEVALUE123456",
    "123456789:FAKEVALUE1234567890FAKEVALUE1234",
    "-----BEGIN PRIVATE KEY-----\nFAKEVALUE123456"
  ];
  for (const sample of samples) {
    assert.doesNotMatch(Core.redactCodeSecrets(sample), /FAKEVALUE|RkFLRVZBTFVF/, sample);
  }
});

test("connection reads respect explicit deny rules and native control approval is wired", () => {
  const app = read("app.js");
  const main = read("desktop/main.js");
  const panel = read("browser-panel.js");
  assert.ok(app.includes("AgentForgePermission.connectionDecision"));
  for (const text of ["dialog.showMessageBox", "will-redirect", "isSensitiveBrowserUrl", "nativeConfirmAction"]) {
    assert.ok(main.includes(text), text);
  }
  assert.ok(panel.includes("adoptAgentTab"));
  assert.equal(panel.includes("allow-popups-to-escape-sandbox"), false);
});

test("N1/N2: secret value/path hidden past old 50k/20k scan windows is still caught", () => {
  const pad = "x".repeat(60000);
  // Secret-like value after 60k of padding in raw arguments text.
  const byValue = Core.toolActionResource({
    name: "run_command",
    argumentsText: JSON.stringify({ command: "echo ok", note: pad, tail: "api_key=FAKEVALUE123456" })
  });
  assert.equal(byValue.secretArgs, true);
  // Secret path after 60k of padding in a shell command.
  const byPath = Core.permissionDecisionForTool({
    mode: "full",
    call: { name: "run_command", arguments: { command: `echo ${pad} ; cat /proj/.env` } }
  });
  assert.notEqual(byPath.action, "allow");
  // Oversized arguments (> scan cap) fail closed to ask, never allow.
  const oversized = Core.permissionDecisionForTool({
    mode: "full",
    call: { name: "read_file", argumentsText: JSON.stringify({ path: "a.js", note: "y".repeat(300000) }) }
  });
  assert.equal(oversized.action, "ask");
  // Secret key buried after 100 sibling entries / deep nesting is caught.
  const many = {};
  for (let i = 0; i < 150; i++) many[`k${i}`] = i;
  many.password = "FAKEVALUE123456";
  assert.equal(Core.toolActionResource({ name: "mystery", arguments: many }).secretArgs, true);
  let deep = { token: "FAKEVALUE123456" };
  for (let i = 0; i < 6; i++) deep = { wrap: deep };
  assert.equal(Core.toolActionResource({ name: "mystery", arguments: deep }).secretArgs, true);
});

test("N3: glob matching has no regex backtracking blowup", () => {
  const started = Date.now();
  assert.equal(Core.globMatch("*a".repeat(20) + "b", "a".repeat(200)), false);
  assert.equal(Core.globMatch("*a".repeat(30) + "b", "a".repeat(1000)), false);
  assert.equal(Core.globMatch("**/a/**/b/**/c", "x/a/y/b/z/c"), true);
  assert.equal(Core.globMatch("**/*", "a/b"), true);
  assert.equal(Core.globMatch("src/**/*.js", "src/deep/app.js"), true);
  assert.equal(Core.globMatch("src/**/*.js", "src/app.js"), true);
  assert.ok(Date.now() - started < 2000, "glob matching must stay fast");
});

test("N4: bridge and control queues are capped", () => {
  const main = read("desktop/main.js");
  const control = read("desktop/control.js");
  for (const text of ["BRIDGE_QUEUE_CAPS", "Desktop task queue is full", "Desktop file queue is full"]) {
    assert.ok(main.includes(text), text);
  }
  assert.ok(control.includes("QUEUE_CAP"));
  assert.ok(control.includes("Control action queue is full"));
});
