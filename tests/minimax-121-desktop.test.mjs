/* MiniMax 1.2.2 desktop/Android findings: behavioral tests.
   Real servers and real child processes where feasible; assertions
   are on payloads/outcomes, not source text. */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PortManager, parseCommand } = require("../desktop/ports.js");
const {
  createCodeRunner, parseCodeCommand, resolveCwd, cleanEnv
} = require("../desktop/code-runner.js");
const {
  createControlService, validateScopedPath, normalizeUrl
} = require("../desktop/control.js");
const main = require("../desktop/main.js");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function tempDir(prefix) {
  const base = path.join(process.cwd(), ".test-tmp");
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}
function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}
function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}
function request(port, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port, path: options.path || "/",
      method: options.method || "GET", headers: options.headers || {}
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode, headers: res.headers,
        body: Buffer.concat(chunks).toString("utf8")
      }));
    });
    req.once("error", reject);
    req.end(options.body || "");
  });
}

test("C3: malformed gateway cookie returns 401 instead of crashing the process", async () => {
  const upstream = http.createServer((_req, res) => res.end("ok"));
  const targetPort = await listen(upstream);
  const manager = new PortManager({ confirmAction: async () => true });
  try {
    const gateway = await manager.startForward({ targetPort, scope: "lan", expiresMinutes: 5 });
    for (const cookie of ["agentforge_gateway=%E0%A4%A", "agentforge_gateway=%", "agentforge_gateway=%zz%1"]) {
      const bad = await request(gateway.listenPort, { headers: { Cookie: cookie } });
      assert.equal(bad.status, 401, cookie);
    }
    // Server (and process) still alive and functional afterwards.
    const good = await request(gateway.listenPort, {
      headers: { Authorization: `Bearer ${gateway.token}` }
    });
    assert.equal(good.status, 200);
    assert.equal(good.body, "ok");
  } finally {
    await manager.killSwitch();
    await close(upstream);
  }
});

test("gateway request body is bounded (413 past the cap)", async () => {
  let received = 0;
  const upstream = http.createServer((req, res) => {
    req.on("data", (chunk) => { received += chunk.length; });
    req.on("end", () => res.end("done"));
  });
  const targetPort = await listen(upstream);
  const manager = new PortManager({ confirmAction: async () => true });
  try {
    const gateway = await manager.startForward({ targetPort, scope: "lan", expiresMinutes: 5 });
    const body = Buffer.alloc(11 * 1024 * 1024, 0x61);
    const result = await request(gateway.listenPort, {
      method: "POST",
      headers: { Authorization: `Bearer ${gateway.token}`, "Content-Type": "application/octet-stream" },
      body
    }).catch((error) => ({ status: 0, body: String(error.message) }));
    assert.equal(result.status, 413);
    assert.ok(received <= 10 * 1024 * 1024 + 65536, `upstream received ${received}`);
  } finally {
    await manager.killSwitch();
    await close(upstream);
  }
});

test("killSwitch hard path closes the 0.0.0.0 gateway listener", async () => {
  const upstream = http.createServer((_req, res) => res.end("ok"));
  const targetPort = await listen(upstream);
  const manager = new PortManager({
    confirmAction: async () => true, killSwitchTimeoutMs: 200
  });
  try {
    const gateway = await manager.startForward({ targetPort, scope: "lan", expiresMinutes: 5 });
    assert.equal((await request(gateway.listenPort, {
      headers: { Authorization: `Bearer ${gateway.token}` }
    })).status, 200);
    // Simulate a wedged stop: killSwitch must still close the server.
    manager.stopForward = () => new Promise(() => {});
    await manager.killSwitch();
    await assert.rejects(
      () => request(gateway.listenPort, { headers: { Authorization: `Bearer ${gateway.token}` } }),
      /ECONNREFUSED|ECONNRESET/);
    assert.equal(manager.status().forwards.length, 0);
  } finally {
    await close(upstream);
  }
});

test("inline-code and remote-code payloads are refused in both runners", () => {
  const blocked = [
    'node -e "process.exit(0)"', "node -pe 1", "node --eval=1",
    "node -r ./evil.js server.cjs", "node --inspect server.cjs", "node",
    'python3 -c "import os"', "python -Ic pass", "php -r phpinfo()",
    "ruby -e puts(1)", "deno eval 1", "bun -e 1", "npx evil-package",
    "npm exec evil-package", "pnpm dlx evil-package", "yarn dlx evil",
    "./node server.cjs", "/tmp/node server.cjs"
  ];
  for (const command of blocked) {
    assert.throws(() => parseCodeCommand(command), undefined, `code-runner: ${command}`);
  }
  for (const command of blocked.filter((c) => !c.startsWith("php") && !c.startsWith("ruby"))) {
    assert.throws(() => parseCommand(command), undefined, `ports: ${command}`);
  }
  for (const command of ["npm run dev", "node server.cjs", "node --version", "./gradlew test", "python3 -m pytest -q", "npm test"]) {
    assert.ok(parseCodeCommand(command).args.length >= 0, command);
  }
  for (const command of ["npm run dev", "node server.cjs", "python3 -m http.server 8000"]) {
    assert.ok(parseCommand(command).args.length >= 0, command);
  }
});

test("git payloads: fsmonitor/config/output/secret-object escapes refused", () => {
  const blocked = [
    "git -c core.fsmonitor=evil status",
    "git status -c core.fsmonitor=evil",
    "git -C /etc status",
    "git show HEAD:.env",
    "git show HEAD~1:config/credentials.json",
    "git show HEAD:.ssh/id_rsa",
    "git diff --no-index /etc/passwd x.txt",
    "git log --output=/tmp/stolen.txt",
    "git log --ext-diff",
    "git branch -D main",
    "git branch new-branch",
    "git diff --git-dir=/elsewhere/.git"
  ];
  for (const command of blocked) {
    assert.throws(() => parseCodeCommand(command), undefined, command);
  }
  for (const command of ["git status", "git show HEAD:src/a.js", "git diff --stat", "git branch", "git log --oneline -5"]) {
    assert.equal(parseCodeCommand(command).name, "git", command);
  }
});

test("real git repo: git show of a committed .env is refused, normal show works, fsmonitor never runs",
  { timeout: 30000 }, async () => {
    const dir = tempDir("af121-git-");
    const marker = path.join(dir, "fsmonitor-ran");
    try {
      const git = (args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
      git(["init", "-q"]);
      git(["config", "user.email", "test@example.invalid"]);
      git(["config", "user.name", "Test"]);
      fs.writeFileSync(path.join(dir, ".env"), "SECRET=hunter2\n");
      fs.writeFileSync(path.join(dir, "a.txt"), "hello\n");
      git(["add", "-A"]);
      git(["commit", "-qm", "init"]);
      // Hostile repo config: status would execute this via fsmonitor.
      const hook = path.join(dir, "hook.sh");
      fs.writeFileSync(hook, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`, { mode: 0o755 });
      git(["config", "core.fsmonitor", hook]);

      const runner = createCodeRunner({ confirmAction: async () => true });
      await assert.rejects(
        runner.run({ command: "git show HEAD:.env", cwd: dir, workspaceRoots: [dir] }),
        /secret/i);
      const shown = await runner.run({
        command: "git show HEAD:a.txt", cwd: dir, workspaceRoots: [dir]
      });
      assert.equal(shown.exitCode, 0);
      assert.ok(shown.stdout.includes("hello"));
      const status = await runner.run({
        command: "git status --porcelain", cwd: dir, workspaceRoots: [dir]
      });
      assert.equal(status.exitCode, 0);
      assert.equal(fs.existsSync(marker), false, "repo fsmonitor must not execute");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("cwd guard is fail-closed and symlink/ADS aware", () => {
  const dir = tempDir("af121-cwd-");
  try {
    assert.throws(() => resolveCwd(dir, []), /fail-closed/);
    assert.throws(() => resolveCwd(dir, undefined), /fail-closed/);
    assert.throws(() => resolveCwd(os.tmpdir(), [dir]), /outside/);
    assert.equal(resolveCwd(dir, [dir]), fs.realpathSync(dir));
    assert.throws(() => resolveCwd(`${dir}:stream`, [dir]), /alias|does not exist/);

    const manager = new PortManager({ confirmAction: async () => true });
    const link = path.join(dir, "etc-link");
    const systemDir = process.platform === "win32"
      ? (process.env.SystemRoot || "C:\\Windows")
      : "/etc";
    fs.symlinkSync(systemDir, link, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => manager.validateCwd(link), /system folder/);
    assert.throws(() => manager.validateCwd(process.platform === "win32" ? path.parse(dir).root : "/"), /root|system/);
    assert.equal(manager.validateCwd(dir, [dir]), fs.realpathSync(dir));
    const scoped = new PortManager({ workspaceRoots: [dir] });
    assert.throws(() => scoped.validateCwd(os.tmpdir()), /outside/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("cleanEnv strips secrets and code-loading hooks, keeps basics", () => {
  const cleaned = cleanEnv({
    PATH: "/usr/bin", HOME: "/home/user", LANG: "en_US.UTF-8",
    AWS_ACCESS_KEY_ID: "AKIAEXAMPLE", AWS_SECRET_ACCESS_KEY: "x",
    DATABASE_URL: "postgres://user:pass@host/db", REDIS_URL: "redis://:pass@host",
    NODE_OPTIONS: "--require /tmp/evil.js", PYTHONPATH: "/tmp/evil",
    LD_PRELOAD: "/tmp/evil.so", GIT_CONFIG_COUNT: "1",
    GIT_SSH_COMMAND: "evil", SIGNING_KEY: "x", MY_SESSION_COOKIE: "x",
    OPENAI_API_KEY: "x", SSH_AUTH_SOCK: "/tmp/agent.sock",
    PROJECT_URL: "https://example.com"
  });
  for (const gone of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "DATABASE_URL",
    "REDIS_URL", "NODE_OPTIONS", "PYTHONPATH", "LD_PRELOAD", "GIT_SSH_COMMAND",
    "SIGNING_KEY", "MY_SESSION_COOKIE", "OPENAI_API_KEY", "SSH_AUTH_SOCK"]) {
    assert.equal(cleaned[gone], undefined, gone);
  }
  assert.equal(cleaned.PATH, "/usr/bin");
  assert.equal(cleaned.HOME, "/home/user");
  assert.equal(cleaned.PROJECT_URL, "https://example.com");
  // Runner-set git overrides neutralize repo-config command execution.
  assert.equal(cleaned.GIT_CONFIG_KEY_0, "core.fsmonitor");
  assert.equal(cleaned.GIT_CONFIG_VALUE_0, "false");
});

test("dev server child does not inherit main-process secrets (real spawn)", async () => {
  const dir = tempDir("af121-dev-");
  fs.writeFileSync(path.join(dir, "server.cjs"), `
    const http = require("node:http");
    http.createServer((_req, res) => res.end(
      (process.env.AF121_SECRET_TOKEN || "absent") + "|" +
      (process.env.NODE_OPTIONS || "absent"))
    ).listen(Number(process.env.PORT), process.env.HOST);
  `);
  const probe = net.createServer();
  const port = await listen(probe);
  await close(probe);
  process.env.AF121_SECRET_TOKEN = "should-not-leak";
  process.env.NODE_OPTIONS = "--max-old-space-size=64";
  const manager = new PortManager({ confirmAction: async () => true });
  try {
    await manager.startDevServer({ command: "node server.cjs", cwd: dir, port, workspaceRoots: [dir] });
    let body = "";
    for (let i = 0; i < 40 && !body; i++) {
      try { body = (await request(port)).body; } catch { await sleep(50); }
    }
    assert.equal(body, "absent|absent");
  } finally {
    delete process.env.AF121_SECRET_TOKEN;
    delete process.env.NODE_OPTIONS;
    await manager.killSwitch();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("SSH tunnel: strict host keys by default, TOFU only as explicit approved opt-in", async () => {
  const calls = [];
  const approvals = [];
  const fakeChild = {
    pid: 999998, exitCode: null,
    stdout: { on() {} }, stderr: { on() {} },
    once(event, callback) { if (event === "spawn") queueMicrotask(callback); },
    kill() { this.exitCode = 0; return true; }
  };
  const manager = new PortManager({
    platform: "linux",
    confirmAction: async (req) => { approvals.push(req); return true; },
    spawn: (file, args) => { calls.push([file, args]); return fakeChild; }
  });
  try {
    await manager.startSshTunnel({
      host: "example.com", user: "dev", remotePort: 9000, targetPort: 3000, expiresMinutes: 5
    });
    assert.ok(calls[0][1].includes("StrictHostKeyChecking=yes"));
    assert.ok(!calls[0][1].join(" ").includes("accept-new"));
    await manager.startSshTunnel({
      host: "example.com", user: "dev", remotePort: 9001, targetPort: 3000,
      expiresMinutes: 5, acceptNewHostKey: true
    });
    assert.ok(calls[1][1].includes("StrictHostKeyChecking=accept-new"));
    assert.ok(approvals[1].reason.includes("TRUST"), "TOFU spelled out in native dialog");
    await assert.rejects(
      manager.startSshTunnel({
        host: "example.com", remotePort: 9002, targetPort: 3000, expiresMinutes: 5,
        identityFile: "/etc/passwd"
      }),
      /home folder|does not exist/);
  } finally {
    await manager.killSwitch();
  }
});

test("SSRF: private/link-local/metadata hosts refused, loopback and public allowed", () => {
  for (const url of [
    "http://169.254.169.254/latest/meta-data", "https://192.168.1.1/admin",
    "https://10.0.0.5/", "https://172.16.0.9/", "https://[fd00::1]/",
    "https://[fe80::1]/", "http://[::ffff:192.168.1.1]/",
    "https://router.local/", "https://service.internal/", "http://0.0.0.0:2375/"
  ]) {
    assert.equal(main.normalizeBrowserUrl(url), "", `main: ${url}`);
    assert.equal(normalizeUrl(url), "", `control: ${url}`);
  }
  assert.equal(main.normalizeBrowserUrl("http://localhost:3000/app"), "http://localhost:3000/app");
  assert.equal(main.normalizeBrowserUrl("http://127.0.0.1:5173/"), "http://127.0.0.1:5173/");
  assert.equal(main.normalizeBrowserUrl("http://example.com/docs"), "https://example.com/docs");
  assert.equal(main.normalizeBrowserUrl("javascript:alert(1)"), "");
  assert.equal(main.normalizeBrowserUrl("file:///etc/passwd"), "");
  assert.equal(main.normalizeBrowserUrl("https://user:pass@example.com/"), "");
});

test("control open_external validates through the same SSRF policy (real service)", async () => {
  const opened = [];
  const service = createControlService({
    platform: "linux", env: {},
    confirmAction: async () => true,
    shell: { openExternal: async (url) => { opened.push(url); }, openPath: async () => "" },
    getBrowserView: () => ({ webContents: { getURL: () => "https://example.com/" } }),
    listBrowserTabs: () => []
  });
  service.configure({ enabled: true, mode: "ask", roots: [] });
  await assert.rejects(
    service.execute({ scope: "browser", action: "open_external", args: { url: "http://169.254.169.254/" } }),
    /http and https/);
  const ok = await service.execute({
    scope: "browser", action: "open_external", args: { url: "https://example.com/docs" }
  });
  assert.equal(ok.result.opened, "https://example.com/docs");
  assert.deepEqual(opened, ["https://example.com/docs"]);
  service.dispose();
});

test("control scoped paths: ADS/UNC rejected, real write/read round-trip, exe open refused", async () => {
  const dir = tempDir("af121-control-");
  try {
    assert.throws(() => validateScopedPath(path.join(dir, "a.txt:hidden"), [dir]), /alias/);
    assert.throws(() => validateScopedPath("\\\\server\\share\\a.txt", [dir]), /alias|outside/);
    assert.throws(() => validateScopedPath(path.join(dir, "trailing. "), [dir]), /alias/);
    const opened = [];
    const service = createControlService({
      platform: "linux", env: {},
      confirmAction: async () => true,
      shell: { openExternal: async () => {}, openPath: async (p) => { opened.push(p); return ""; } }
    });
    service.configure({ enabled: true, mode: "ask", roots: [dir] });
    const written = await service.execute({
      scope: "computer", action: "file_write",
      args: { path: path.join(dir, "note.txt"), text: "hello control" }
    });
    assert.equal(fs.readFileSync(written.result.path, "utf8"), "hello control");
    const read = await service.execute({
      scope: "computer", action: "file_read", args: { path: path.join(dir, "note.txt") }
    });
    assert.equal(read.result.text, "hello control");
    fs.writeFileSync(path.join(dir, "evil.exe"), "MZ");
    await assert.rejects(
      service.execute({ scope: "computer", action: "file_open", args: { path: path.join(dir, "evil.exe") } }),
      /Executable/);
    assert.deepEqual(opened, []);
    service.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("bridge tokens expire, approval cannot replay, decisions cannot replay (real server)",
  { timeout: 30000 }, async () => {
    const code = "WXYZ2345";
    const codeHash = crypto.createHash("sha256").update(code).digest("hex");
    const port = 47900 + Math.floor(Math.random() * 400);
    const base = `http://127.0.0.1:${port}`;
    await main.startBridge({
      hostMode: "localhost", port, codeHash,
      scopes: ["status", "approvals"], expiresAt: Date.now() + 600000
    });
    try {
      main.updateBridgeSnapshot({
        desktopName: "AgentForge Desktop", version: "1.2.2",
        agents: [], tasks: [], approvals: [{ id: "ap121", status: "pending" }]
      });
      const pairing = await fetch(`${base}/v1/pairing/requests`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceName: "Phone", code, scopes: ["status", "approvals"] })
      });
      const { id } = await pairing.json();
      main.approvePairing(id, true);
      // Replay: approving again must not mint another token.
      const tokensBefore = main._bridge.tokens.size;
      main.approvePairing(id, true);
      assert.equal(main._bridge.tokens.size, tokensBefore);
      const collected = await (await fetch(`${base}/v1/pairing/requests/${id}`, {
        headers: { "x-agentforge-pairing-code": code }
      })).json();
      assert.ok(collected.token);
      const auth = { Authorization: `Bearer ${collected.token}`, "Content-Type": "application/json" };
      assert.equal((await fetch(`${base}/v1/status`, { headers: auth })).status, 200);

      const decide = (approvalId) => fetch(`${base}/v1/approvals/${approvalId}/decision`, {
        method: "POST", headers: auth, body: JSON.stringify({ approved: true })
      });
      assert.equal((await decide("ap121")).status, 202);
      assert.equal((await decide("ap121")).status, 409, "replayed decision refused");
      assert.equal((await decide("nope-unknown")).status, 404);

      // Expiry: backdate the token record; auth must now fail.
      for (const record of main._bridge.tokens.values()) record.expiresAt = Date.now() - 1;
      assert.equal((await fetch(`${base}/v1/status`, { headers: auth })).status, 401);
    } finally {
      await main.stopBridge({ clearTokens: true });
    }
    assert.equal(main._bridge.tokens.size, 0, "explicit stop revokes tokens");
  });

test("code runner concurrency guard and cancellation (real spawn)", { timeout: 30000 }, async () => {
  const dir = tempDir("af121-runner-");
  fs.writeFileSync(path.join(dir, "sleep.cjs"), "setTimeout(() => {}, 30000);\n");
  const runner = createCodeRunner({ confirmAction: async () => true, maxConcurrent: 1 });
  try {
    const first = runner.run({
      command: "node sleep.cjs", cwd: dir, workspaceRoots: [dir],
      timeoutMs: 20000, runId: "first"
    });
    await sleep(300);
    assert.equal(runner.activeCount(), 1);
    await assert.rejects(
      runner.run({ command: "node sleep.cjs", cwd: dir, workspaceRoots: [dir] }),
      /busy/);
    assert.equal(runner.cancel("first"), true);
    const result = await first;
    assert.equal(result.cancelled, true);
    assert.ok(result.durationMs < 10000, `cancelled promptly (${result.durationMs}ms)`);
    assert.equal(runner.activeCount(), 0);
    assert.equal(runner.cancel("first"), false);
  } finally {
    runner.cancelAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("SIGKILL escalation survives parent exit and reaps SIGTERM-ignoring grandchild",
  { timeout: 30000, skip: process.platform === "win32" ? "POSIX signals" : false }, async () => {
    const dir = tempDir("af121-orphan-");
    const heartbeat = path.join(dir, "heartbeat.txt");
    fs.writeFileSync(path.join(dir, "child.cjs"), `
      process.on("SIGTERM", () => {});
      setInterval(() => require("node:fs").appendFileSync(${JSON.stringify(heartbeat)}, "x"), 80);
    `);
    fs.writeFileSync(path.join(dir, "parent.cjs"), `
      const { spawn } = require("node:child_process");
      spawn(process.execPath, ["child.cjs"], { stdio: "ignore" });
      setTimeout(() => {}, 30000);
    `);
    const runner = createCodeRunner({ confirmAction: async () => true });
    try {
      const timed = await runner.run({
        command: "node parent.cjs", cwd: dir, workspaceRoots: [dir], timeoutMs: 1200
      });
      assert.equal(timed.timedOut, true);
      // Parent exits on SIGTERM almost immediately; the SIGKILL
      // escalation fires 1.2s after the timeout. Wait past it, then
      // require the heartbeat to be stable.
      await sleep(2000);
      const size1 = fs.existsSync(heartbeat) ? fs.statSync(heartbeat).size : 0;
      await sleep(800);
      const size2 = fs.existsSync(heartbeat) ? fs.statSync(heartbeat).size : 0;
      assert.ok(size1 > 0, "grandchild ran");
      assert.equal(size2, size1, "grandchild heartbeat stopped after escalation");
    } finally {
      runner.cancelAll();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("identical pending port approvals cannot stack (replay/burst guard)", async () => {
  const upstream = http.createServer((_req, res) => res.end("ok"));
  const targetPort = await listen(upstream);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const manager = new PortManager({
    confirmAction: async () => { await gate; return true; }
  });
  try {
    const first = manager.startForward({ targetPort, scope: "lan", expiresMinutes: 5 });
    await sleep(50);
    await assert.rejects(
      manager.startForward({ targetPort, scope: "lan", expiresMinutes: 5 }),
      /already pending/);
    release();
    const gateway = await first;
    assert.ok(gateway.listenPort > 0);
  } finally {
    release();
    await manager.killSwitch();
    await close(upstream);
  }
});

test("Android manifest/config: no cleartext/mixed/backup, scoped file paths", () => {
  const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  const attr = (name) => {
    const marker = `${name}="`;
    const start = manifest.indexOf(marker);
    assert.ok(start >= 0, `${name} present`);
    return manifest.slice(start + marker.length, manifest.indexOf('"', start + marker.length));
  };
  assert.equal(attr("android:allowBackup"), "false");
  assert.equal(attr("android:usesCleartextTraffic"), "false");
  assert.equal(attr("android:networkSecurityConfig"), "@xml/network_security_config");

  const config = JSON.parse(read("mobile/capacitor.config.json"));
  assert.equal(config.server.cleartext, false);
  assert.equal(config.android.allowMixedContent, false);
  const staged = JSON.parse(read("mobile/android/app/src/main/assets/capacitor.config.json"));
  assert.equal(staged.server.cleartext, false);
  assert.equal(staged.android.allowMixedContent, false);

  const filePaths = read("mobile/android/app/src/main/res/xml/file_paths.xml");
  assert.equal(filePaths.includes("<external-path"), false, "no shared external storage root");
  assert.ok(filePaths.includes("<files-path"));
  assert.ok(filePaths.includes("<cache-path"));

  const nsc = read("mobile/android/app/src/main/res/xml/network_security_config.xml");
  assert.ok(nsc.includes('<base-config cleartextTrafficPermitted="false">'));
  assert.ok(nsc.includes(">localhost<"));
  assert.equal(nsc.includes("192.168"), false, "no LAN cleartext exception");
});
