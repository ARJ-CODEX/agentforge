import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");

const call = (name, args) => ({ name, argumentsText: JSON.stringify(args || {}) });

test("run-engine API is exported from core", () => {
  for (const name of [
    "PERMISSION_EFFECTS", "globMatch", "normalizePermissionRule", "normalizePermissionRules",
    "evaluatePermission", "ApprovalLedger", "LoopGuard", "isInsideRoots",
    "externalDirectoryDecision", "planCompaction", "CompactionGate", "applyCompaction",
    "forkConversation", "StagedRevert", "planChildAgent", "ChildReportQueue",
    "mergeConfigLayers", "resolveLayeredConfig", "parseCommandArgs", "expandCommandTemplate",
    "truncateToolOutput", "summariseDiagnostics", "toolActionResource", "permissionDecisionForTool"
  ]) assert.ok(name in Core, `missing export ${name}`);
  assert.deepEqual([...Core.PERMISSION_EFFECTS], ["allow", "ask", "deny"]);
});

test("glob matching", () => {
  assert.equal(Core.globMatch("src/*.js", "src/app.js"), true);
  assert.equal(Core.globMatch("src/*.js", "src/deep/app.js"), false);
  assert.equal(Core.globMatch("src/**", "src/deep/app.js"), true);
  assert.equal(Core.globMatch("src/**", "src"), true);
  assert.equal(Core.globMatch("src/**", "srcx/app.js"), false);
  assert.equal(Core.globMatch("**/test.js", "test.js"), true);
  assert.equal(Core.globMatch("**/test.js", "a/b/test.js"), true);
  assert.equal(Core.globMatch("a/**/b", "a/b"), true);
  assert.equal(Core.globMatch("a/**/b", "a/x/y/b"), true);
  assert.equal(Core.globMatch("git *", "git status"), true);
  assert.equal(Core.globMatch("*", "anything/at/all"), true);
  assert.equal(Core.globMatch("file?.txt", "file1.txt"), true);
  assert.equal(Core.globMatch("file?.txt", "file/.txt"), false);
  assert.equal(Core.globMatch("a+b", "a+b"), true);
  assert.equal(Core.globMatch("a+b", "aaab"), false);
  assert.equal(Core.globMatch("SRC/*.JS", "src/app.js"), true);
  assert.equal(Core.globMatch("", "x"), false);
  assert.equal(Core.globMatch("*".repeat(200), "x".repeat(100)), false);
  assert.equal(Core.globMatch("x".repeat(5000), "x".repeat(5000)), false);
  assert.equal(Core.globMatch(null, null), false);
});

test("permission rule normalization is bounded and hostile-safe", () => {
  assert.deepEqual(Core.normalizePermissionRule({ action: "read", resource: "src/**", effect: "ALLOW" }),
    { action: "read", resource: "src/**", effect: "allow" });
  assert.deepEqual(Core.normalizePermissionRule({ permission: "shell", pattern: "git *", decision: "ask" }),
    { action: "shell", resource: "git *", effect: "ask" });
  assert.equal(Core.normalizePermissionRule({ action: "read", effect: "bogus" }), null);
  assert.equal(Core.normalizePermissionRule({ action: "read; rm -rf", effect: "allow" }), null);
  assert.equal(Core.normalizePermissionRule({ action: "read", resource: "a\nb", effect: "allow" }), null);
  assert.equal(Core.normalizePermissionRule(null), null);
  assert.equal(Core.normalizePermissionRule([{ action: "read", effect: "allow" }]), null);
  const many = Array.from({ length: 5000 }, () => ({ action: "read", resource: "*", effect: "allow" }));
  assert.equal(Core.normalizePermissionRules(many).length, 500);
  assert.deepEqual(Core.normalizePermissionRules("nope"), []);
  assert.deepEqual(Core.normalizeWorkspaceRoots(["/proj/", "/proj", "C:\\work\\", 42, "", "/a\0b"]),
    ["/proj", "C:\\work"]);
});

test("ordered permission rules, last match wins", () => {
  const rules = [
    { action: "shell", resource: "*", effect: "ask" },
    { action: "shell", resource: "git *", effect: "allow" },
    { action: "shell", resource: "git push*", effect: "deny" },
    { action: "edit", resource: "src/**", effect: "allow" }
  ];
  assert.equal(Core.evaluatePermission(rules, "shell", "git status").effect, "allow");
  assert.equal(Core.evaluatePermission(rules, "shell", "git push origin").effect, "deny");
  assert.equal(Core.evaluatePermission(rules, "shell", "npm test").effect, "ask");
  assert.equal(Core.evaluatePermission(rules, "edit", "src/a/b.js").effect, "allow");
  assert.equal(Core.evaluatePermission(rules, "read", "README.md").effect, "ask");
  assert.equal(Core.evaluatePermission([], "read", "x", "allow").effect, "allow");
  assert.equal(Core.evaluatePermission([], "read", "x", "bogus").effect, "ask");
  assert.equal(Core.evaluatePermission([{ action: "mcp_*", resource: "*", effect: "deny" }], "mcp_search", "x").effect, "deny");
  // Mutating a rule in place must not serve a stale cached decision.
  const mutable = [{ action: "read", resource: "*", effect: "allow" }];
  assert.equal(Core.evaluatePermission(mutable, "read", "a.js").effect, "allow");
  mutable[0].effect = "deny";
  assert.equal(Core.evaluatePermission(mutable, "read", "a.js").effect, "deny");
});

test("secret resources hard-denied unless exact-path allow wins last", () => {
  const broad = [{ action: "read", resource: "*", effect: "allow" }];
  for (const path of ["project/.env", "keys/id_rsa", "certs/site.pem", "app/credentials.json", "config/secrets.yaml"]) {
    assert.equal(Core.evaluatePermission(broad, "read", path).effect, "deny", path);
    assert.equal(Core.evaluatePermission(broad, "read", path).secret, true, path);
  }
  const exact = [...broad, { action: "read", resource: "project/.env.example", effect: "allow" }];
  assert.equal(Core.evaluatePermission(exact, "read", "project/.env.example").effect, "allow");
  assert.equal(Core.evaluatePermission(exact, "read", "project/.env").effect, "deny");
  const denyAfter = [...exact, { action: "read", resource: "*", effect: "deny" }];
  assert.equal(Core.evaluatePermission(denyAfter, "read", "project/.env.example").effect, "deny");
  // A glob allow that happens to cover the path is not an exact allow.
  assert.equal(Core.evaluatePermission(
    [{ action: "read", resource: "project/*", effect: "allow" }], "read", "project/.env").effect, "deny");
});

test("approval ledger once/always/revoke and deny precedence", () => {
  const ledger = new Core.ApprovalLedger();
  const rules = [{ action: "shell", resource: "*", effect: "ask" }];
  ledger.approveOnce("shell", "npm test");
  assert.equal(ledger.decide(rules, "shell", "npm test").effect, "allow");
  assert.equal(ledger.decide(rules, "shell", "npm test").effect, "ask");
  ledger.approveAlways("shell", "git status");
  assert.equal(ledger.decide(rules, "shell", "git status").effect, "allow");
  assert.equal(ledger.decide(rules, "shell", "git push").effect, "ask", "saved approvals are exact, never globs");
  ledger.revoke("shell", "git status");
  assert.equal(ledger.decide(rules, "shell", "git status").effect, "ask");
  const deny = [{ action: "shell", resource: "*", effect: "deny" }];
  ledger.approveAlways("shell", "*");
  ledger.approveOnce("shell", "ls");
  assert.equal(ledger.decide(deny, "shell", "ls").effect, "deny");
  assert.equal(ledger.hasOnce("shell", "ls"), true, "once approval is not consumed by a deny");
  // Saved broad approval cannot open a secret; saved exact-path can.
  const broad = new Core.ApprovalLedger();
  broad.approveAlways("read", "*");
  assert.equal(broad.decide([], "read", "proj/.env").effect, "deny");
  const exact = new Core.ApprovalLedger();
  exact.approveAlways("read", "proj/.env");
  assert.equal(exact.decide([], "read", "proj/.env").effect, "allow");
  assert.equal(exact.decide([{ action: "read", resource: "*", effect: "deny" }], "read", "proj/.env").effect, "deny");
  exact.clear();
  assert.deepEqual(exact.savedRules(), []);
});

test("loop guard trips on repeated identical call, hostile args safe", () => {
  const guard = new Core.LoopGuard(3);
  assert.equal(guard.record("read", { path: "a.js" }).tripped, false);
  assert.equal(guard.record("read", { path: "b.js" }).tripped, false);
  assert.equal(guard.record("read", { path: "a.js" }).tripped, false);
  assert.equal(guard.record("read", { path: "a.js" }).tripped, true);
  guard.reset();
  assert.equal(guard.record("read", { path: "a.js" }).repeats, 1);
  const keyOrder = new Core.LoopGuard(2);
  keyOrder.record("edit", { a: 1, b: 2 });
  assert.equal(keyOrder.record("edit", { b: 2, a: 1 }).tripped, true);
  const circular = { name: "x" };
  circular.self = circular;
  const hostile = new Core.LoopGuard(2, 5);
  assert.equal(hostile.record("tool", circular).tripped, false);
  assert.equal(hostile.record("tool", { n: 10n, fn: () => 1 }).tripped, false);
  const secret = hostile.record("shell", { command: "deploy token=supersecretvalue123" });
  assert.equal(secret.signature.includes("supersecretvalue123"), false);
  const clamped = new Core.LoopGuard(999, 99999);
  assert.equal(clamped.threshold, 10);
  assert.equal(clamped.window, 200);
});

test("workspace roots: traversal, siblings, windows paths", () => {
  const roots = ["/home/user/project"];
  assert.equal(Core.isInsideRoots("/home/user/project/src/a.js", roots), true);
  assert.equal(Core.isInsideRoots("/home/user/project", roots), true);
  assert.equal(Core.isInsideRoots("/home/user/projectile/x", roots), false);
  assert.equal(Core.isInsideRoots("/home/user/project/../secret.txt", roots), false);
  assert.equal(Core.isInsideRoots("/home/user/project/src/../../secret.txt", roots), false);
  assert.equal(Core.isInsideRoots("/home/user/project/./src/../a.js", roots), true);
  assert.equal(Core.isInsideRoots("C:\\Work\\Project\\a.js", ["c:/work/project"]), true);
  assert.equal(Core.isInsideRoots("C:\\Work\\Other\\a.js", ["c:/work/project"]), false);
  assert.equal(Core.isInsideRoots("/etc/passwd", ["/"]), true);
  assert.equal(Core.isInsideRoots("project/src/a.js", ["project"]), true);
  assert.equal(Core.isInsideRoots("../outside.txt", ["project"]), false);
  assert.equal(Core.isInsideRoots("/a\0b", roots), false);
  assert.equal(Core.isInsideRoots("/x", []), false);
  assert.equal(Core.isInsideRoots(null, null), false);
});

test("external directory guard", () => {
  const roots = ["/home/user/project"];
  assert.equal(Core.externalDirectoryDecision("/home/user/project/src/a.js", roots, []).external, false);
  const out = Core.externalDirectoryDecision("/etc/passwd", roots, []);
  assert.equal(out.external, true);
  assert.equal(out.effect, "ask");
  assert.equal(out.boundary, "/etc/*");
  const allowed = Core.externalDirectoryDecision("/home/user/other/x.txt", roots,
    [{ action: "external_directory", resource: "/home/user/other/*", effect: "allow" }]);
  assert.equal(allowed.effect, "allow");
  const exactAllowed = Core.externalDirectoryDecision("/home/user/other/x.txt", roots,
    [{ action: "external_directory", resource: "/home/user/other/x.txt", effect: "allow" }]);
  assert.equal(exactAllowed.effect, "allow");
  assert.equal(Core.externalDirectoryDecision("/home/user/project/../.env", roots,
    [{ action: "external_directory", resource: "/home/user/*", effect: "allow" }]).effect, "deny");
  assert.equal(Core.externalDirectoryDecision("/home/user/other/.env", roots,
    [{ action: "external_directory", resource: "/home/user/other/.env", effect: "allow" }]).effect, "allow");
});

test("compaction planning keeps recent tail and prunes tool output", () => {
  const messages = [];
  for (let i = 0; i < 40; i++) messages.push({ id: `m${i}`, role: "user", content: "x".repeat(4000) });
  messages.push({ id: "tool1", role: "tool", content: "y".repeat(20000) });
  for (let i = 0; i < 5; i++) messages.push({ id: `r${i}`, role: "assistant", content: "recent ".repeat(100) });
  const plan = Core.planCompaction(messages, { contextLimit: 20000, keepTokens: 2000 });
  assert.equal(plan.needed, true);
  assert.ok(plan.tailTokens <= 2000 + 1000);
  assert.ok(plan.summariseCount > 30);
  assert.ok(plan.pruneCandidates.length >= 1);
  assert.ok(plan.idempotencyKey.startsWith("compact:"));
  assert.equal(Core.planCompaction([{ role: "user", content: "hi" }], { contextLimit: 128000 }).needed, false);
  const defaulted = Core.planCompaction(messages, { contextLimit: 20000 });
  assert.equal(defaulted.keepTokens, Math.floor(defaulted.targetTokens * 0.5), "default tail is half the 42% target");
  assert.equal(Core.planCompaction(null).totalTokens, 0);
  assert.equal(Core.planCompaction("junk", { contextLimit: "x", keepTokens: NaN }).needed, false);
});

test("compaction gate merges repeats and retries overflow once", () => {
  const gate = new Core.CompactionGate();
  const plan = Core.planCompaction([{ role: "user", content: "x".repeat(90000) }], { contextLimit: 10000, keepTokens: 100 });
  assert.equal(gate.request(plan).merged, false);
  assert.equal(gate.request(plan).merged, true);
  gate.complete();
  assert.equal(gate.request(plan).merged, false);
  assert.equal(gate.overflowDecision().retry, true);
  assert.equal(gate.overflowDecision().retry, false);
  gate.resetOverflow();
  assert.equal(gate.overflowDecision().retry, true);
  assert.equal(new Core.CompactionGate().request(null).merged, false);
});

test("applyCompaction preserves tail, labels checkpoint, prunes tool outputs", () => {
  const messages = [];
  for (let i = 0; i < 20; i++) messages.push({ id: `m${i}`, role: i % 5 === 0 ? "tool" : "user", content: "x".repeat(4000), createdAt: 1000 + i });
  messages.push({ id: "tail-tool", role: "tool", content: "z".repeat(9000), createdAt: 5000 });
  messages.push({ id: "tail-user", role: "user", content: "latest question", createdAt: 6000,
    attachments: [{ id: "a1", name: "n.txt", extractedText: "note" }] });
  const conversation = {
    id: "c1", title: "Work", agentId: "agent-1", messages,
    toolOutputs: [
      { id: "old", toolName: "shell", text: "old output", createdAt: 1500 },
      { id: "new", toolName: "shell", text: "new output", createdAt: 5500 }
    ]
  };
  const plan = Core.planCompaction(messages, { contextLimit: 10000, keepTokens: 3000 });
  const applied = Core.applyCompaction(conversation, { summary: "Decided X. token=supersecretvalue123", plan, now: 9999 });
  assert.equal(applied.messages[0].role, "system");
  assert.match(applied.messages[0].content, /Context summary checkpoint/);
  assert.match(applied.messages[0].content, /not the original text/);
  assert.equal(applied.messages[0].content.includes("supersecretvalue123"), false);
  assert.equal(applied.messages.at(-1).id, "tail-user");
  assert.equal(applied.messages.at(-1).content, "latest question");
  assert.ok(applied.messages.at(-2).content.length < 9000, "bulky tail tool output pruned");
  assert.equal(applied.compaction.label, "summary-checkpoint");
  assert.equal(applied.compaction.summarisedCount, plan.summariseCount);
  assert.ok(applied.compaction.prunedToolOutputs >= 1);
  assert.deepEqual(applied.toolOutputs.map((entry) => entry.id), ["new"]);
  assert.equal(applied.updatedAt, 9999);
  // Original conversation is untouched and the tail is a deep copy.
  assert.equal(conversation.messages.length, messages.length);
  applied.messages.at(-1).attachments[0].extractedText = "mutated";
  assert.equal(conversation.messages.at(-1).attachments[0].extractedText, "note");
  // Normalized state round-trips the compaction metadata.
  const normalized = Core.normalizeState({ conversations: [applied], agents: [{ id: "agent-1" }] });
  assert.equal(normalized.conversations[0].compaction.summarisedCount, plan.summariseCount);
  // Array form and no-op form.
  const arrayForm = Core.applyCompaction(messages, "summary text", plan);
  assert.equal(arrayForm.messages[0].role, "system");
  assert.equal(arrayForm.compaction.summarisedCount, plan.summariseCount);
  const noop = Core.applyCompaction({ id: "c2", messages: [{ id: "1", role: "user", content: "hi" }] }, { summary: "s" });
  assert.equal(noop.messages.length, 1);
  assert.equal(Core.applyCompaction(null, { summary: "s" }), null);
  assert.equal(Core.applyCompaction(42, null), null);
});

test("fork conversation deep-copies messages and attachments", () => {
  const conv = { id: "c1", title: "Work", agentId: "a1", folderId: "f1", messages: [
    { id: "1", role: "user", content: "one", attachments: [{ id: "att1", name: "a.txt", extractedText: "data" }] },
    { id: "2", role: "assistant", content: "two" },
    { id: "3", role: "user", content: "three" }
  ], toolOutputs: [{ id: "t1", toolName: "shell", text: "out", createdAt: 1 }] };
  const fork = Core.forkConversation(conv, "2", "c2", 123);
  assert.equal(fork.messages.length, 2);
  assert.equal(fork.parentId, "c1");
  assert.equal(fork.forkedAtMessageId, "2");
  assert.match(fork.title, /\(branch\)$/);
  assert.equal(fork.createdAt, 123);
  fork.messages[0].content = "mutated";
  fork.messages[0].attachments[0].extractedText = "mutated";
  assert.equal(conv.messages[0].content, "one");
  assert.equal(conv.messages[0].attachments[0].extractedText, "data");
  assert.equal(Core.forkConversation(conv, "missing", "c3"), null);
  assert.equal(Core.forkConversation({ id: "c", messages: [] }, null, "c4"), null);
  assert.equal(Core.forkConversation(null, "x", "y"), null);
  const again = Core.forkConversation(fork, "1", "c5", 124);
  assert.equal(again.title, "Work (branch)");
  const circular = { id: "cc", title: "Loop", messages: [{ id: "1", role: "user", content: "x" }] };
  circular.messages[0].self = circular.messages[0];
  assert.ok(Core.forkConversation(circular, "1", "c6", 1));
});

test("staged revert: cancel restores, commit reports paths", () => {
  const conv = { id: "c1", messages: [
    { id: "1", role: "user", content: "first", createdAt: 100 },
    { id: "2", role: "assistant", content: "done", createdAt: 200 },
    { id: "3", role: "user", content: "second", createdAt: 300 }
  ] };
  const changes = [
    { path: "src/a.js", at: 150 }, { path: "src/b.js", at: 350 }, { path: "src/b.js", at: 360 },
    { path: "src/c.js", at: "junk" }, null
  ];
  const staged = new Core.StagedRevert(conv, "3", changes);
  assert.equal(staged.state, "staged");
  assert.equal(staged.prompt, "second");
  assert.deepEqual(staged.filePaths, ["src/b.js"]);
  staged.cancel();
  assert.equal(staged.commit(), null);
  const staged2 = new Core.StagedRevert(conv, "3", changes);
  assert.deepEqual(staged2.commit(), { conversationId: "c1", keepMessages: 2, filePaths: ["src/b.js"] });
  assert.equal(staged2.commit(), null, "commit is one-shot");
  assert.equal(new Core.StagedRevert(conv, "nope").state, "invalid");
  assert.equal(new Core.StagedRevert(null, "x").state, "invalid");
});

test("child agent planning: depth cap and parent deny intersection", () => {
  const parent = { depth: 0, rules: [{ action: "shell", resource: "*", effect: "deny" }] };
  const planned = Core.planChildAgent(parent, {
    agentId: "explore", description: "search", prompt: "find x",
    rules: [{ action: "shell", resource: "*", effect: "allow" }, { action: "read", resource: "*", effect: "allow" }]
  });
  assert.equal(planned.ok, true);
  assert.equal(planned.child.depth, 1);
  assert.equal(Core.evaluatePermission(planned.child.rules, "shell", "ls").effect, "deny");
  assert.equal(Core.evaluatePermission(planned.child.rules, "read", "a.js").effect, "allow");
  assert.equal(Core.planChildAgent({ depth: 1 }, { agentId: "x" }).ok, false);
  assert.equal(Core.planChildAgent({ depth: 1, childAgentMaxDepth: 2 }, { agentId: "x" }).ok, true);
  assert.equal(Core.planChildAgent({ depth: 3 }, { agentId: "x", maxDepth: 99 }).ok, true);
  assert.equal(Core.planChildAgent({ depth: 4 }, { agentId: "x", maxDepth: 99 }).ok, false);
  // Child exact-path secret allow cannot beat a parent deny appended last.
  const secretChild = Core.planChildAgent(
    { depth: 0, permissionRules: [{ action: "read", resource: "*", effect: "deny" }] },
    { agentId: "x", permissionRules: [{ action: "read", resource: "proj/.env", effect: "allow" }] });
  assert.equal(Core.evaluatePermission(secretChild.child.rules, "read", "proj/.env").effect, "deny");
  assert.equal(Core.planChildAgent(null, null).ok, true);
  const queue = new Core.ChildReportQueue(2);
  queue.push({ n: 1 }); queue.push({ n: 2 }); queue.push({ n: 3, message: "token=supersecretvalue123" });
  const drained = queue.drain();
  assert.deepEqual(drained.map((r) => r.n), [2, 3]);
  assert.equal(drained[1].message.includes("supersecretvalue123"), false);
  assert.equal(queue.size, 0);
  queue.push("plain report");
  assert.equal(queue.drain()[0].message, "plain report");
});

test("layered config merge with append rules and pollution guard", () => {
  const merged = Core.mergeConfigLayers([
    { model: "a", ui: { theme: "dark", font: 14 }, permissions: [{ action: "read", resource: "*", effect: "allow" }] },
    { ui: { font: 16 }, permissions: [{ action: "shell", resource: "*", effect: "ask" }] },
    JSON.parse('{"__proto__":{"polluted":true},"model":"b","nested":{"constructor":{"polluted":true}}}')
  ]);
  assert.equal(merged.model, "b");
  assert.equal(merged.ui.theme, "dark");
  assert.equal(merged.ui.font, 16);
  assert.equal(merged.permissions.length, 2);
  assert.equal({}.polluted, undefined);
  assert.equal(merged.nested.constructor.polluted, undefined);
  const source = { ui: { font: 14 }, list: [{ x: 1 }] };
  const copy = Core.mergeConfigLayers([source]);
  copy.ui.font = 99; copy.list[0].x = 99;
  assert.equal(source.ui.font, 14);
  assert.equal(source.list[0].x, 1);
  assert.equal(Core.mergeConfigLayers([{ a: 1 }, { a: undefined }]).a, 1);
  assert.deepEqual(Core.mergeConfigLayers([null, 42, "x"]), {});
});

test("resolveLayeredConfig: global + agent + project + session", () => {
  const resolved = Core.resolveLayeredConfig({
    settings: {
      permissionMode: "ask", childAgentMaxDepth: 2,
      permissionRules: [{ action: "read", resource: "*", effect: "allow" }],
      workspaceRoots: ["/global"]
    },
    agent: { permissionRules: [{ action: "shell", resource: "git *", effect: "allow" }] },
    project: { config: {
      permissions: [{ action: "edit", resource: "src/**", effect: "allow" }],
      workspaceRoots: ["/proj"]
    } },
    session: {
      permissionMode: "plan",
      permissionRules: [{ action: "shell", resource: "git push*", effect: "deny" }],
      workspaceRoots: ["/proj", "/session"]
    }
  });
  assert.equal(resolved.permissionMode, "plan");
  assert.equal(resolved.childAgentMaxDepth, 2);
  assert.equal(resolved.permissionRules.length, 4);
  assert.deepEqual(resolved.permissions, resolved.permissionRules);
  assert.deepEqual(resolved.workspaceRoots, ["/global", "/proj", "/session"]);
  assert.equal(Core.evaluatePermission(resolved.permissionRules, "shell", "git status").effect, "allow");
  assert.equal(Core.evaluatePermission(resolved.permissionRules, "shell", "git push origin").effect, "deny");
  const positional = Core.resolveLayeredConfig(
    { permissionRules: [{ action: "read", resource: "*", effect: "ask" }] },
    { permissions: [{ action: "read", resource: "docs/**", effect: "allow" }], workspaceRoots: ["/p"] },
    { childAgentMaxDepth: 99 });
  assert.equal(positional.permissionRules.length, 2);
  assert.equal(positional.childAgentMaxDepth, 4);
  assert.deepEqual(positional.workspaceRoots, ["/p"]);
  const hostile = Core.resolveLayeredConfig(JSON.parse('{"settings":{"__proto__":{"polluted":true}}}'));
  assert.equal({}.polluted, undefined);
  assert.deepEqual(hostile.permissionRules, []);
});

test("command template expansion without shell injection", () => {
  assert.equal(Core.expandCommandTemplate("Review $ARGUMENTS for bugs", "src/auth.ts"), "Review src/auth.ts for bugs");
  assert.equal(Core.expandCommandTemplate("Check $1. Focus on $2.", "api stable branch"), "Check api. Focus on stable branch.");
  assert.equal(Core.expandCommandTemplate("Compare $1 with $2", "api stable branch"), "Compare api with stable branch");
  assert.equal(Core.expandCommandTemplate("Explain", "src/cache.ts"), "Explain\n\nsrc/cache.ts");
  assert.deepEqual(Core.parseCommandArgs(`"two words" 'three words' plain`), ["two words", "three words", "plain"]);
  assert.deepEqual(Core.parseCommandArgs(`"a \\"quoted\\" word" tail`), ['a "quoted" word', "tail"]);
  assert.deepEqual(Core.parseCommandArgs(`"unterminated rest`), ["unterminated rest"]);
  assert.equal(Core.expandCommandTemplate("Hi $1 $2", "only"), "Hi only ");
  assert.equal(Core.expandCommandTemplate("Cost $$5 for $1", "item"), "Cost $5 for item");
  // Argument text stays literal: no shell substitution, no $-pattern tricks.
  assert.equal(Core.expandCommandTemplate("Run $ARGUMENTS", "$(rm -rf /) `id` $& $$"), "Run $(rm -rf /) `id` $& $$");
  assert.equal(Core.expandCommandTemplate("Echo $1", "'$HOME; rm -rf /'"), "Echo $HOME; rm -rf /");
  assert.equal(typeof Core.expandCommandTemplate(null, null), "string");
  assert.equal(Core.parseCommandArgs(Array.from({ length: 500 }, (_, i) => `a${i}`).join(" ")).length, 64);
});

test("tool output truncation bounds, redaction, head and tail", () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
  const out = Core.truncateToolOutput(lines, { maxLines: 100, maxBytes: 100000 });
  assert.equal(out.truncated, true);
  assert.match(out.text, /line 0/);
  assert.match(out.text, /line 4999/);
  assert.ok(out.outputLines <= 101);
  assert.equal(out.lines, 5000);
  const small = Core.truncateToolOutput("hello", {});
  assert.equal(small.truncated, false);
  assert.equal(small.text, "hello");
  const bytes = Core.truncateToolOutput("x".repeat(500000), { maxBytes: 4096 });
  assert.ok(bytes.bytes <= 4096, `bytes ${bytes.bytes}`);
  const multibyte = Core.truncateToolOutput("é".repeat(100000), { maxBytes: 4096 });
  assert.ok(multibyte.bytes <= 4096, `bytes ${multibyte.bytes}`);
  const secret = Core.truncateToolOutput("token=supersecretvalue123 done", {});
  assert.equal(secret.text.includes("supersecretvalue123"), false);
  assert.equal(Core.truncateToolOutput(null).text, "");
  assert.equal(Core.truncateToolOutput(42).text, "42");
});

test("diagnostics summary bounds and redaction", () => {
  const summary = Core.summariseDiagnostics([
    { severity: "error", file: "a.js", line: 3, message: "boom token=supersecretvalue123" },
    { severity: "warning", file: "a.js", line: 5, message: "careful" },
    { severity: "error", file: "b.js", line: 1, message: "bad" },
    { severity: "weird", file: "b.js", message: "?" },
    null
  ]);
  assert.equal(summary.counts.error, 2);
  assert.equal(summary.counts.warning, 1);
  assert.equal(summary.clean, false);
  assert.equal(JSON.stringify(summary).includes("supersecretvalue123"), false);
  assert.equal(Core.summariseDiagnostics([]).clean, true);
  const huge = Core.summariseDiagnostics(Array.from({ length: 20000 }, (_, i) => ({ severity: "info", file: `f${i}.js`, message: "m" })), 5);
  assert.equal(huge.files.length, 5);
  assert.equal(huge.truncated, true);
  assert.equal(Core.summariseDiagnostics("junk").total, 0);
});

test("toolActionResource extraction from path/file/command/url/query/text/name", () => {
  assert.deepEqual(
    (({ action, resource, resourceKind }) => ({ action, resource, resourceKind }))(
      Core.toolActionResource(call("read_file", { path: "src/a.js", query: "q" }))),
    { action: "read", resource: "src/a.js", resourceKind: "path" });
  assert.equal(Core.toolActionResource(call("read_file", { file: "src/b.js" })).resource, "src/b.js");
  const shell = Core.toolActionResource(call("run_command", { cwd: "/proj", command: "git status" }));
  assert.equal(shell.action, "shell");
  assert.equal(shell.resource, "git status");
  const network = Core.toolActionResource(call("fetch_url", { url: "https://example.com/x", path: "a.js" }));
  assert.equal(network.action, "network");
  assert.equal(network.resource, "https://example.com/x");
  assert.equal(Core.toolActionResource(call("search_knowledge", { query: "release notes" })).resource, "release notes");
  assert.equal(Core.toolActionResource(call("save_memory", { text: "remember this" })).resource, "remember this");
  assert.equal(Core.toolActionResource(call("mystery_tool", {})).resource, "mystery_tool");
  assert.equal(Core.toolActionResource({ function: { name: "read_file", arguments: '{"path":"fn.js"}' } }).resource, "fn.js");
  assert.equal(Core.toolActionResource({ name: "read_file", arguments: { input: { path: "deep.js" } } }).resource, "deep.js");
  assert.equal(Core.toolActionResource(call("write_file", { path: "out.txt", content: "data" })).action, "edit");
  const mcp = Core.toolActionResource(call("read_file", { path: "a.js" }), true);
  assert.ok(mcp.actions.includes("read") && mcp.actions.includes("mcp"));
  const secretShell = Core.toolActionResource(call("run_command", { command: "cat /proj/.env" }));
  assert.deepEqual(secretShell.secretPaths, ["/proj/.env"]);
  const credentialUrl = Core.toolActionResource(call("fetch_url", { url: "https://user:pass1234@example.com/x" }));
  assert.equal(credentialUrl.resource.includes("pass1234"), false);
  assert.equal(Core.toolActionResource(null).action, "tool");
});

test("permissionDecisionForTool mode matrix", () => {
  const decide = (input) => Core.permissionDecisionForTool(input).action;
  // Plan denies everything, even explicit allow rules and read-only tools.
  assert.equal(decide({ mode: "plan", call: call("calculator", { expression: "1+1" }) }), "deny");
  assert.equal(decide({ mode: "plan", rules: [{ action: "*", resource: "*", effect: "allow" }],
    call: call("read_file", { path: "a.js" }) }), "deny");
  // Ask: default ask, explicit allow/deny rules win.
  assert.equal(decide({ mode: "ask", call: call("calculator", { expression: "1+1" }) }), "ask");
  assert.equal(decide({ mode: "ask", rules: [{ action: "shell", resource: "git *", effect: "allow" }],
    call: call("run_command", { command: "git status" }) }), "allow");
  assert.equal(decide({ mode: "ask", rules: [{ action: "shell", resource: "*", effect: "deny" }],
    call: call("run_command", { command: "ls" }) }), "deny");
  // Auto: read-only built-ins and plain reads inside roots; writes ask.
  assert.equal(decide({ mode: "auto", call: call("search_memory", { query: "x" }) }), "allow");
  assert.equal(decide({ mode: "auto", call: call("read_file", { path: "/proj/a.js" }), workspaceRoots: ["/proj"] }), "allow");
  assert.equal(decide({ mode: "auto", call: call("save_memory", { text: "x" }) }), "ask");
  assert.equal(decide({ mode: "auto", call: call("mcp_tool", {}), isMcp: true }), "ask");
  // Full: ordinary allow; destructive, MCP, deny rules, secrets still stop.
  assert.equal(decide({ mode: "full", call: call("save_memory", { text: "x" }) }), "allow");
  assert.equal(decide({ mode: "full", call: call("delete_file", { path: "/proj/a.js" }), workspaceRoots: ["/proj"] }), "ask");
  assert.equal(decide({ mode: "full", call: call("mcp_tool", {}), isMcp: true }), "ask");
  assert.equal(decide({ mode: "full", rules: [{ action: "shell", resource: "*", effect: "deny" }],
    call: call("run_command", { command: "ls" }) }), "deny");
  assert.equal(decide({ mode: "full", rules: [{ action: "shell", resource: "*", effect: "ask" }],
    call: call("run_command", { command: "ls" }) }), "ask");
  assert.equal(decide({ mode: "full", call: call("read_file", { path: "/proj/.env" }), workspaceRoots: ["/proj"] }), "deny");
  assert.equal(decide({ mode: "full", rules: [{ action: "read", resource: "*", effect: "allow" }],
    call: call("read_file", { path: "/proj/.env" }), workspaceRoots: ["/proj"] }), "deny");
  assert.equal(decide({ mode: "full", rules: [{ action: "read", resource: "/proj/.env", effect: "allow" }],
    call: call("read_file", { path: "/proj/.env" }), workspaceRoots: ["/proj"] }), "allow");
  // Shell reaching for a secret path is denied; exact-path allow is the exception.
  assert.equal(decide({ mode: "full", call: call("run_command", { command: "cat /proj/.env" }), workspaceRoots: ["/proj"] }), "deny");
  assert.equal(decide({ mode: "full", rules: [{ action: "shell", resource: "/proj/.env", effect: "allow" }],
    call: call("run_command", { command: "cat /proj/.env" }), workspaceRoots: ["/proj"] }), "allow");
  // Invalid mode falls back to ask; hostile call shapes do not throw.
  assert.equal(decide({ mode: "bogus", call: call("calculator", {}) }), "ask");
  assert.equal(decide({}), "ask");
  assert.equal(decide(null), "ask");
  const shaped = Core.permissionDecisionForTool({ mode: "ask", call: call("read_file", { path: "/proj/a.js" }), workspaceRoots: ["/proj"] });
  assert.deepEqual(
    { action: shaped.action, resource: shaped.resource, ruleAction: shaped.ruleAction, external: shaped.external },
    { action: "ask", resource: "/proj/a.js", ruleAction: "read", external: false });
  assert.equal(typeof shaped.reason, "string");
});

test("permissionDecisionForTool external paths and parent denies", () => {
  const decide = (input) => Core.permissionDecisionForTool(input);
  const outside = decide({ mode: "full", call: call("read_file", { path: "/etc/passwd" }), workspaceRoots: ["/proj"] });
  assert.equal(outside.action, "ask");
  assert.equal(outside.external, true);
  assert.equal(decide({ mode: "full", rules: [{ action: "external_directory", resource: "/etc/*", effect: "allow" }],
    call: call("read_file", { path: "/etc/passwd" }), workspaceRoots: ["/proj"] }).action, "allow");
  assert.equal(decide({ mode: "full", rules: [{ action: "external_directory", resource: "/etc/*", effect: "deny" }],
    call: call("read_file", { path: "/etc/passwd" }), workspaceRoots: ["/proj"] }).action, "deny");
  assert.equal(decide({ mode: "full", call: call("read_file", { path: "/proj/../etc/passwd" }), workspaceRoots: ["/proj"] }).external, true);
  assert.equal(decide({ mode: "full", call: call("run_command", { command: "cat /etc/passwd" }), workspaceRoots: ["/proj"] }).action, "ask");
  assert.equal(decide({ mode: "full", call: call("read_file", { path: "/other/.env" }), workspaceRoots: ["/proj"] }).action, "deny");
  // Parent denies are appended last and beat child exact allows and Full.
  assert.equal(decide({ mode: "full",
    rules: [{ action: "read", resource: "/proj/.env", effect: "allow" }],
    parentRules: [{ action: "read", resource: "*", effect: "deny" }],
    call: call("read_file", { path: "/proj/.env" }), workspaceRoots: ["/proj"] }).action, "deny");
  assert.equal(decide({ mode: "full",
    rules: [{ action: "shell", resource: "*", effect: "allow" }],
    parentRules: [{ action: "shell", resource: "*", effect: "deny" }, { action: "read", resource: "*", effect: "allow" }],
    call: call("run_command", { command: "ls" }) }).action, "deny");
  // Parent deny on read also intersects an MCP read tool.
  assert.equal(decide({ mode: "full", isMcp: true,
    parentRules: [{ action: "read", resource: "*", effect: "deny" }],
    call: call("read_file", { path: "/proj/a.js" }), workspaceRoots: ["/proj"] }).action, "deny");
  assert.equal(decide({ mode: "full", isMcp: true,
    rules: [{ action: "mcp", resource: "*", effect: "deny" }],
    call: call("read_file", { path: "/proj/a.js" }), workspaceRoots: ["/proj"] }).action, "deny");
});

test("permissionDecisionForTool ledger integration", () => {
  const ledger = new Core.ApprovalLedger();
  ledger.approveOnce("shell", "npm test");
  const input = { mode: "ask", ledger, call: call("run_command", { command: "npm test" }) };
  assert.equal(Core.permissionDecisionForTool(input).action, "allow");
  assert.equal(Core.permissionDecisionForTool(input).action, "ask");
  ledger.approveAlways("shell", "git status");
  assert.equal(Core.permissionDecisionForTool({ mode: "ask", ledger, call: call("run_command", { command: "git status" }) }).action, "allow");
  assert.equal(Core.permissionDecisionForTool({ mode: "ask", ledger, call: call("run_command", { command: "git push" }) }).action, "ask");
  assert.equal(Core.permissionDecisionForTool({ mode: "full", ledger,
    rules: [{ action: "shell", resource: "*", effect: "deny" }],
    call: call("run_command", { command: "git status" }) }).action, "deny");
  // A one-time tool approval is not consumed while an external ask blocks.
  const externalLedger = new Core.ApprovalLedger();
  externalLedger.approveOnce("read", "/etc/passwd");
  const blocked = Core.permissionDecisionForTool({ mode: "ask", ledger: externalLedger,
    rules: [{ action: "read", resource: "*", effect: "allow" }],
    call: call("read_file", { path: "/etc/passwd" }), workspaceRoots: ["/proj"] });
  assert.equal(blocked.action, "ask");
  assert.equal(blocked.external, true);
  assert.equal(externalLedger.hasOnce("read", "/etc/passwd"), true);
  externalLedger.approveOnce("external_directory", "/etc/*");
  assert.equal(Core.permissionDecisionForTool({ mode: "ask", ledger: externalLedger,
    rules: [{ action: "read", resource: "*", effect: "allow" }],
    call: call("read_file", { path: "/etc/passwd" }), workspaceRoots: ["/proj"] }).action, "allow");
});

test("state normalization: rules, roots, depth, slug, tool outputs", () => {
  const state = Core.normalizeState({
    settings: {
      permissionRules: [{ action: "read", resource: "*", effect: "allow" }, { bad: true }],
      workspaceRoots: ["/proj/", "/proj", 42],
      childAgentMaxDepth: 99
    },
    agents: [{ id: "a1", permissionRules: [{ action: "shell", resource: "git *", effect: "ASK" }] }],
    conversations: [{
      id: "c1", agentId: "a1", parentId: "c0", forkedAtMessageId: "m1", depth: 2,
      compaction: { compactedAt: 5, summarisedCount: 3 },
      toolOutputs: [{ toolName: "shell", text: `token=supersecretvalue123 ${"x".repeat(30000)}` }],
      messages: [{ id: "m1", role: "tool", name: "shell", toolCallId: "call-1", content: "done" }]
    }],
    prompts: [
      { title: "Review Code!", body: "x" },
      { title: "Review Code", body: "y" },
      { title: "Custom", slug: "My Command", body: "z" }
    ],
    codeProjects: [{
      name: "P", files: [{ path: "a.js", content: "1" }],
      config: { permissions: [{ action: "edit", resource: "src/**", effect: "allow" }], workspaceRoots: ["/proj"], permissionMode: "ask", intensity: "deep" }
    }]
  });
  assert.deepEqual(state.settings.permissionRules, [{ action: "read", resource: "*", effect: "allow" }]);
  assert.deepEqual(state.settings.workspaceRoots, ["/proj"]);
  assert.equal(state.settings.childAgentMaxDepth, 4);
  assert.deepEqual(state.agents[0].permissionRules, [{ action: "shell", resource: "git *", effect: "ask" }]);
  const conversation = state.conversations[0];
  assert.equal(conversation.parentId, "c0");
  assert.equal(conversation.forkedAtMessageId, "m1");
  assert.equal(conversation.compaction.summarisedCount, 3);
  assert.equal(conversation.toolOutputs.length, 1);
  assert.equal(conversation.toolOutputs[0].truncated, true);
  assert.ok(conversation.toolOutputs[0].text.length <= 16384);
  assert.equal(conversation.toolOutputs[0].text.includes("supersecretvalue123"), false);
  assert.equal(conversation.messages[0].name, "shell");
  assert.equal(conversation.messages[0].toolCallId, "call-1");
  assert.deepEqual(state.prompts.map((p) => p.slug), ["review-code", "review-code-2", "my-command"]);
  assert.equal(conversation.depth, 2);
  assert.equal(conversation.childDepth, 2);
  assert.deepEqual(state.codeProjects[0].config, {
    permissions: [{ action: "edit", resource: "src/**", effect: "allow" }],
    workspaceRoots: ["/proj"], permissionMode: "ask", intensity: "deep"
  });
  const defaults = Core.defaultState();
  assert.deepEqual(defaults.settings.permissionRules, []);
  assert.deepEqual(defaults.settings.workspaceRoots, []);
  assert.equal(defaults.settings.childAgentMaxDepth, 1);
  assert.deepEqual(defaults.agents[0].permissionRules, []);
  assert.deepEqual(defaults.codeProjects[0].config, { permissions: [], workspaceRoots: [], permissionMode: "", intensity: "" });
  // Hostile shapes normalize instead of throwing.
  const hostile = Core.normalizeState({
    settings: { permissionRules: "x", workspaceRoots: {}, childAgentMaxDepth: "deep" },
    conversations: [{ id: "c", parentId: "../../etc", compaction: "x", toolOutputs: [null, 42, { text: 1 }], messages: [] }],
    prompts: [{ title: "!!!", body: "b" }]
  });
  assert.deepEqual(hostile.settings.permissionRules, []);
  assert.equal(hostile.settings.childAgentMaxDepth, 1);
  assert.equal(hostile.conversations[0].parentId, "");
  assert.equal(hostile.conversations[0].compaction, null);
  assert.equal(hostile.conversations[0].toolOutputs.length, 1);
});

test("export/import round-trip preserves run-engine state safely", () => {
  const state = Core.normalizeState({
    settings: { permissionRules: [{ action: "read", resource: "*", effect: "allow" }], workspaceRoots: ["/proj"], childAgentMaxDepth: 2 },
    conversations: [{ id: "c1", parentId: "c0", forkedAtMessageId: "m1", messages: [{ id: "m1", role: "user", content: "hi" }] }],
    prompts: [{ title: "Review Code", body: "x" }],
    codeProjects: [{ name: "P", files: [{ path: "a.js", content: "1" }],
      config: { permissions: [{ action: "edit", resource: "*", effect: "allow" }], workspaceRoots: ["/proj"] } }]
  });
  const restored = Core.parseImport(JSON.stringify(Core.exportState(state)));
  assert.deepEqual(restored.settings.permissionRules, state.settings.permissionRules);
  assert.deepEqual(restored.settings.workspaceRoots, ["/proj"]);
  assert.equal(restored.settings.childAgentMaxDepth, 2);
  assert.equal(restored.conversations[0].parentId, "c0");
  assert.equal(restored.prompts[0].slug, "review-code");
  // Shareable project export strips local roots; importing a project never
  // grants the permissions embedded in the file.
  const exported = Core.exportCodeProject(state.codeProjects[0]);
  assert.deepEqual(exported.project.config.workspaceRoots, []);
  const imported = Core.parseCodeProjectImport(JSON.stringify(exported));
  assert.deepEqual(imported.config, { permissions: [], workspaceRoots: [] });
});

test("token estimate is script aware", () => {
  assert.equal(Core.estimateTokens(""), 0);
  assert.ok(Core.estimateTokens("hello world, this is a test") >= 5);
  assert.ok(Core.estimateTokens("你好世界你好世界") >= 8);
});

test("hostile inputs do not throw", () => {
  for (const bad of [null, undefined, 42, "x", {}, [null], [{ action: 1 }]]) {
    assert.ok(Core.evaluatePermission(bad, null, null).effect);
    assert.ok(Core.planCompaction(bad).totalTokens >= 0);
    assert.ok(Core.mergeConfigLayers([bad]));
    assert.equal(typeof Core.expandCommandTemplate(bad, bad), "string");
    assert.ok(Core.truncateToolOutput(bad).text !== undefined);
    assert.ok(Core.summariseDiagnostics(bad).total >= 0);
    assert.ok(Core.permissionDecisionForTool(bad).action);
    assert.ok(Core.toolActionResource(bad).action);
  }
});

test("stress: 100k permission evaluations stay fast and correct", () => {
  const rules = [];
  for (let i = 0; i < 200; i++) rules.push({ action: "read", resource: `dir${i}/**`, effect: i % 2 ? "allow" : "deny" });
  const start = Date.now();
  let allows = 0;
  for (let i = 0; i < 100000; i++) {
    if (Core.evaluatePermission(rules, "read", `dir${i % 200}/file.js`).effect === "allow") allows++;
  }
  assert.equal(allows, 50000);
  assert.ok(Date.now() - start < 30000, `too slow: ${Date.now() - start}ms`);
});

test("stress: compaction plan over 20k messages and tool decisions", () => {
  const messages = Array.from({ length: 20000 }, (_, i) => ({
    id: `m${i}`, role: i % 3 ? "assistant" : "tool", content: "word ".repeat(50)
  }));
  const start = Date.now();
  const plan = Core.planCompaction(messages, { contextLimit: 128000, keepTokens: 15000 });
  assert.equal(plan.needed, true);
  assert.ok(plan.tailStart > 0 && plan.tailStart < 20000);
  assert.ok(Date.now() - start < 30000);
  const rules = [{ action: "read", resource: "/proj/**", effect: "allow" }];
  let allowed = 0;
  for (let i = 0; i < 10000; i++) {
    const decision = Core.permissionDecisionForTool({
      mode: "ask", rules, workspaceRoots: ["/proj"],
      call: call("read_file", { path: `/proj/file${i % 50}.js` })
    });
    if (decision.action === "allow") allowed++;
  }
  assert.equal(allowed, 10000);
  const guard = new Core.LoopGuard(3, 50);
  for (let i = 0; i < 10000; i++) guard.record("read", { path: `f${i % 100}.js`, nested: { i } });
  assert.ok(guard.history.length <= 50);
});
