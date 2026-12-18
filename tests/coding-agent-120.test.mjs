import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const { createCodeRunner, parseCodeCommand } = require("../desktop/code-runner.js");
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("multi-file proposals parse labeled blocks and reject unsafe, duplicate, truncated, unlabeled", () => {
  const reply = [
    "File: src/a.js", "```js", "const a = 1;", "```",
    "### src/b.js", "```js", "const b = 2;", "```",
    "File: src/a.js", "```js", "const a = 3;", "```",
    "File: .env", "```", "SECRET=x", "```",
    "```js", "const unlabeled = true;", "```"
  ].join("\n");
  const parsed = Core.parseCodeProposals(reply, { defaultPath: "src/a.js" });
  assert.deepEqual(parsed.files.map((f) => f.path), ["src/a.js", "src/b.js"]);
  assert.equal(parsed.rejected.length, 3);
  const single = Core.parseCodeProposals("```js\nconst x = 1;\n```", { defaultPath: "src/x.js" });
  assert.deepEqual(single.files.map((f) => f.path), ["src/x.js"]);
  const truncated = Core.parseCodeProposals("File: src/x.js\n```js\nconst x = 1;", { defaultPath: "src/x.js" });
  assert.equal(truncated.files.length, 0);
  assert.equal(truncated.truncatedFence, true);
  const traversal = Core.parseCodeProposals("File: ../evil.js\n```js\nx\n```");
  assert.equal(traversal.files.length, 0);
});

test("proposal validation warns on shrink, placeholders, secrets, and JSON errors", () => {
  const project = Core.normalizeCodeProject({ name: "P", files: [
    { path: "src/big.js", content: "x".repeat(4000) },
    { path: "data.json", content: "{}" }
  ]});
  const [big, json] = Core.validateCodeProposal(project, [
    { path: "src/big.js", content: "// rest of code unchanged" },
    { path: "data.json", content: "{bad" }
  ]);
  assert.ok(big.warnings.some((w) => /smaller|placeholder/.test(w)));
  assert.ok(json.errors.some((e) => /Invalid JSON/.test(e)));
});

test("ranked context puts active, referenced, named, and test files before unrelated files", () => {
  const project = Core.normalizeCodeProject({ name: "P", files: [
    { path: "src/app.js", content: "import './util.js';\nexport const app = 1;" },
    { path: "src/util.js", content: "export const util = 1;" },
    { path: "src/unrelated.js", content: "export const z = 1;" },
    { path: "tests/app.test.mjs", content: "import test from 'node:test';" }
  ]});
  const active = project.files.find((f) => f.path === "src/app.js");
  const ranked = Core.rankCodeContextFiles(project, active.id, "fix util");
  const order = ranked.map((item) => item.file.path);
  assert.equal(order[0], "src/app.js");
  assert.ok(order.indexOf("src/util.js") < order.indexOf("src/unrelated.js"));
  const context = Core.codeContext(project, active.id, "active", 60000, "fix util");
  assert.match(context, /src\/util\.js/);
  assert.match(context, /included:/);
  const tiny = Core.codeContext(project, active.id, "project", 1200, "");
  assert.ok(tiny.length <= 1200);
});

test("static problems find JSON, bracket, empty, and missing-test issues", () => {
  const project = Core.normalizeCodeProject({ name: "P", files: [
    { path: "src/a.js", content: "function f( {\n  return 1;\n" },
    { path: "data.json", content: "{bad" },
    { path: "src/empty.js", content: "" }
  ]});
  const problems = Core.codeProblems(project);
  assert.ok(problems.some((p) => p.kind === "brackets" && p.severity === "error"));
  assert.ok(problems.some((p) => p.kind === "json" && p.severity === "error"));
  assert.ok(problems.some((p) => p.kind === "empty"));
  assert.ok(problems.some((p) => p.kind === "no-tests"));
  const clean = Core.codeProblems(Core.codeProjectTemplate("node"));
  assert.equal(clean.filter((p) => p.severity === "error").length, 0);
});

test("exact edit guards require a unique exact match", () => {
  assert.deepEqual(Core.exactCodeEdit("a b c", "b", "X"), { content: "a X c", replacements: 1 });
  assert.throws(() => Core.exactCodeEdit("a b c", "missing", "X"), /not found exactly/);
  assert.throws(() => Core.exactCodeEdit("a a", "a", "X"), /matches 2 places/);
  assert.equal(Core.exactCodeEdit("a a", "a", "X", { replaceAll: true }).replacements, 2);
  assert.throws(() => Core.exactCodeEdit("a", "", "X"), /non-empty/);
});

test("plan parsing, test-output parsing, checkpoint diff, and diff hunks work", () => {
  assert.deepEqual(Core.parseCodingPlan("Intro\n1. Inspect files\n2. [x] Fix bug\n- Run tests\n"),
    [{ title: "Inspect files", done: false }, { title: "Fix bug", done: true }, { title: "Run tests", done: false }]);
  const project = Core.normalizeCodeProject({ name: "P", files: [{ path: "src/app.js", content: "x" }] });
  const report = Core.parseTestOutput("✖ adds numbers\nsrc/app.js:12:3 TypeError: boom\n3 passed, 1 failed", project);
  assert.equal(report.passed, 3);
  assert.equal(report.failed, 1);
  assert.ok(report.failures.some((f) => f.path === "src/app.js" && f.line === 12));
  assert.equal(Core.parseTestOutput("ℹ pass 10\nℹ fail 0").clean, true);
  const changed = Core.normalizeCodeProject({ name: "P", files: [
    { path: "a.js", content: "1" }, { path: "b.js", content: "2" }
  ]});
  const diff = Core.checkpointDiff(changed, { files: [{ path: "a.js", content: "0" }, { path: "c.js", content: "3" }] });
  assert.deepEqual(diff.changed.map((c) => c.path), ["a.js"]);
  assert.deepEqual(diff.added, ["b.js"]);
  assert.deepEqual(diff.removed, ["c.js"]);
  const hunks = Core.diffHunks(Core.diffLines("a\nb\nc\nd\ne\nf\ng", "a\nb\nc\nX\ne\nf\ng").rows, 1);
  assert.equal(hunks[0].hiddenBefore, 2);
});

test("code tools are defined, permission-mapped, and wired in the app", () => {
  const names = Core.builtinToolDefinitions().map((tool) => tool.function.name);
  for (const name of ["code_list_files", "code_read_file", "code_search", "code_problems",
    "code_edit_file", "code_write_file", "code_run_command"]) assert.ok(names.includes(name), name);
  const decide = (name, args) => Core.permissionDecisionForTool({
    mode: "ask", call: { name, argumentsText: JSON.stringify(args) }
  });
  assert.equal(decide("code_edit_file", { path: "src/a.js", oldText: "x", newText: "y" }).ruleAction, "edit");
  assert.equal(decide("code_run_command", { command: "npm test" }).ruleAction, "shell");
  assert.equal(decide("code_read_file", { path: "src/a.js" }).ruleAction, "read");
  const app = read("app.js");
  for (const text of ["executeCodeTool", "exactCodeEdit", "pushCodeBatchUndo", "Apply selected files",
    "Plan first", "Implement (multi-file)", "Problems (static checks)", "Test output & fix loop",
    "Fix these failures with AI", "Run on desktop", "code_run_command"]) {
    assert.ok(app.includes(text), text);
  }
});

test("desktop code runner allowlist, approval, cwd guard, timeout, and grandchild cleanup", async () => {
  assert.equal(parseCodeCommand('npm test -- --grep "a b"').args[3], "a b");
  for (const bad of ["rm -rf /", "npm test; echo hi", "git push origin main", "node x.js | tee log", "curl https://example.com"]) {
    assert.throws(() => parseCodeCommand(bad), undefined, bad);
  }
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agentforge-runner-"));
  const runner = createCodeRunner({ confirmAction: async () => true });
  fs.writeFileSync(path.join(cwd, "answer.cjs"), "console.log(40 + 2);");
  const ok = await runner.run({ command: "node answer.cjs", cwd, workspaceRoots: [cwd], timeoutMs: 10000 });
  assert.equal(ok.exitCode, 0);
  assert.match(ok.stdout, /42/);
  await assert.rejects(
    createCodeRunner({ confirmAction: async () => false }).run({ command: "npm test", cwd, workspaceRoots: [cwd] }),
    /not approved/);
  await assert.rejects(runner.run({ command: "npm test", cwd: os.tmpdir(), workspaceRoots: [cwd] }),
    /outside the configured workspace roots/);
  /* Real grandchild: parent spawns a detached-heartbeat child; timeout
     must kill the whole process group so the heartbeat stops. */
  const heartbeat = path.join(cwd, "heartbeat.txt");
  const script = "const {spawn}=require('child_process');"
    + `spawn(process.execPath,['-e',${JSON.stringify(`setInterval(()=>require('fs').appendFileSync(${JSON.stringify(heartbeat)},'x'),100)`)}],{stdio:'ignore'});`
    + "setTimeout(()=>{},30000);";
  fs.writeFileSync(path.join(cwd, "parent.cjs"), script);
  const timed = await runner.run({ command: "node parent.cjs", cwd, workspaceRoots: [cwd], timeoutMs: 1500 });
  assert.equal(timed.timedOut, true);
  await new Promise((resolve) => setTimeout(resolve, 600));
  const sizeAfterKill = fs.existsSync(heartbeat) ? fs.statSync(heartbeat).size : 0;
  await new Promise((resolve) => setTimeout(resolve, 700));
  const sizeLater = fs.existsSync(heartbeat) ? fs.statSync(heartbeat).size : 0;
  assert.equal(sizeLater, sizeAfterKill, "grandchild heartbeat must stop after timeout tree kill");
  fs.rmSync(cwd, { recursive: true, force: true });
});

test("companion backoff, shortcut resolution, and run estimate are bounded and typing-safe", () => {
  assert.equal(Core.companionPollDelay(0), 5000);
  assert.equal(Core.companionPollDelay(3), 40000);
  assert.equal(Core.companionPollDelay(99), 60000);
  assert.equal(Core.resolveShortcut({ key: "k", ctrlKey: true }, { typing: true }), "focus-search");
  assert.equal(Core.resolveShortcut({ key: "O", ctrlKey: true, shiftKey: true }, { typing: true }), "new-chat");
  assert.equal(Core.resolveShortcut({ key: "?" }, { typing: true }), null);
  assert.equal(Core.resolveShortcut({ key: "?" }, {}), "shortcuts-help");
  assert.equal(Core.resolveShortcut({ key: "1", altKey: true }, { typing: true }), null);
  assert.equal(Core.resolveShortcut({ key: "2", altKey: true }, {}), "go-code");
  assert.equal(Core.resolveShortcut({ key: "k", ctrlKey: true }, { modalOpen: true }), null);
  assert.ok(Core.KEYBOARD_SHORTCUTS.length >= 12);
  const estimate = Core.runEstimate({ prompt: "hello world", historyTokens: 100, intensity: "max",
    provider: { maxOutputTokens: 999999, contextTokens: 128000 } });
  assert.equal(estimate.maxOutputTokens, 16384);
  assert.ok(estimate.costWarning);
  const app = read("app.js");
  for (const text of ["companionPollTick", "stopCompanionPolling", "Pause auto-refresh",
    "shortcutsHelpModal", "run-estimate", "updateRunEstimate"]) assert.ok(app.includes(text), text);
  assert.match(read("style.css"), /\.run-estimate/);
});
