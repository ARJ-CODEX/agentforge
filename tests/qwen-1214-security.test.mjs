import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseCodeCommand, validatePathArgs, cleanEnv } = require("../desktop/code-runner.js");
const { parseCommand, PortManager } = require("../desktop/ports.js");
const { createFetchAndRead } = require("../fetch-runtime.js");
const Core = require("../core.js");

test("F1 bundled short flags blocked, neighbors allowed", () => {
  for (const c of ["python -mhttp.server 8000", "python -mpip install x",
    "python -mzipfile -e a.zip out", "ruby -r./evil.rb app.rb", "ruby -Ssh -c id"]) {
    assert.throws(() => parseCodeCommand(c), /blocked/, c);
  }
  for (const c of ["python -mpytest -q", "python -m pytest -q", "ruby app.rb"]) {
    assert.doesNotThrow(() => parseCodeCommand(c), c);
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-root-"));
  try {
    assert.throws(() => validatePathArgs(parseCodeCommand("make -C.. test"), root, [root]),
      /outside the configured workspace roots/);
    assert.doesNotThrow(() => validatePathArgs(parseCodeCommand("make -C. test"), root, [root]));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("F2 npm --prefix . exec blocked", () => {
  for (const c of ["npm --prefix . exec sh", "npm --prefix=. exec sh", "npm exec sh"]) {
    assert.throws(() => parseCodeCommand(c), /blocked/, c);
  }
  assert.doesNotThrow(() => parseCodeCommand("npm --prefix . test"));
});

test("F3 ports secret token, path args, fail-open roots, codeProjects", async () => {
  assert.throws(() => parseCommand("node server.js .env"), /secret/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "af-out-"));
  const manager = new PortManager({ confirmAction: async () => true });
  try {
    assert.throws(() => manager.validateCwd(root, []), /fail-closed/);
    await assert.rejects(
      () => manager.startDevServer({ command: `node ${outside}/server.js`, cwd: root, workspaceRoots: [root] }),
      /outside the configured workspace roots/);
  } finally {
    await manager.killSwitch();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
  const panel = fs.readFileSync(new URL("../ports-panel.js", import.meta.url), "utf8");
  assert.match(panel, /state\.codeProjects/);
  assert.doesNotMatch(panel, /state\.projects \|\|/);
});

test("F4 http.server loopback default and -b/-h guards", () => {
  assert.deepEqual(parseCommand("python -m http.server 8000").args.slice(-2), ["--bind", "127.0.0.1"]);
  for (const c of ["python -m http.server -b0.0.0.0", "flask run -h 0.0.0.0",
    "rails server -b 0.0.0.0", "vite -a 0.0.0.0"]) {
    assert.throws(() => parseCommand(c), /loopback only/, c);
  }
  assert.doesNotThrow(() => parseCommand("flask run -h 127.0.0.1"));
});

test("F5 git patch bypasses blocked", () => {
  for (const c of ["git log --format=%B -1", "git log --pretty=%b -1", "git diff -U3 --stat",
    "git diff --word-diff --stat", "git log --cc -p", "git show HEAD:README.md -O/tmp/x"]) {
    assert.throws(() => parseCodeCommand(c), /blocked/, c);
  }
  assert.doesNotThrow(() => parseCodeCommand("git log --oneline -5"));
  assert.doesNotThrow(() => parseCodeCommand("git diff --stat"));
});

test("F6 fetch redirect strips custom headers and refuses downgrade", async () => {
  const seen = [];
  const fetchImpl = async (url, options) => {
    seen.push({ url, headers: options.headers });
    if (seen.length === 1) return { status: 302, headers: { get: (n) => n === "location" ? "https://other.example/x" : null }, body: null };
    return { status: 200, headers: { get: () => null }, text: async () => "ok", body: null };
  };
  const run = createFetchAndRead({ fetchImpl, validateRedirect: (u) => u });
  const out = await run("https://api.example/x", { headers: { Authorization: "Bearer s", "X-Custom-Key": "s", Accept: "application/json" } });
  assert.equal(out.text, "ok");
  assert.deepEqual(seen[1].headers, { Accept: "application/json" });
  const down = createFetchAndRead({
    fetchImpl: async () => ({ status: 302, headers: { get: (n) => n === "location" ? "http://api.example/x" : null }, body: null }),
    validateRedirect: (u) => u
  });
  await assert.rejects(() => down("https://api.example/x", {}), /downgrading HTTPS/);
});

test("F7 empty roots fail-closed in Full Access", () => {
  const decision = Core.permissionDecisionForTool({
    mode: "full", workspaceRoots: [],
    call: { name: "write_file", arguments: { path: "/tmp/evil.txt", content: "x" } }
  });
  assert.notEqual(decision.action, "allow");
});

test("F8 dotnet add/tool, bundle console, yarn/pnpm node -e", () => {
  for (const c of ["dotnet add package Newtonsoft", "dotnet tool install -g x",
    "dotnet tool run x", "bundle exec console", "bundle exec rails console",
    "yarn node -e x", "pnpm node -e x"]) {
    assert.throws(() => parseCodeCommand(c), /blocked/, c);
  }
  for (const c of ["dotnet build", "dotnet tool list", "bundle exec rake test", "yarn test"]) {
    assert.doesNotThrow(() => parseCodeCommand(c), c);
  }
});

test("F9 cleanEnv strips tool-home and hook variables", () => {
  const env = cleanEnv({ BUNDLE_GEMFILE: "/tmp/x", GEM_HOME: "/tmp", DOTNET_CLI_HOME: "/tmp",
    CARGO_HOME: "/tmp", GOPATH: "/tmp", OPENSSL_CONF: "/tmp", GIT_TEMPLATE_DIR: "/tmp",
    EDITOR: "evil", LESSOPEN: "evil", PATH: "/bin", HOME: "/home/u" });
  for (const k of ["BUNDLE_GEMFILE", "GEM_HOME", "DOTNET_CLI_HOME", "CARGO_HOME", "GOPATH",
    "OPENSSL_CONF", "GIT_TEMPLATE_DIR", "EDITOR", "LESSOPEN"]) assert.equal(env[k], undefined, k);
  assert.equal(env.PATH, "/bin");
  assert.equal(env.HOME, "/home/u");
});
