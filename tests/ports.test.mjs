import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  PortManager, parseSs, parseNetstat, parseLsof, parseWindowsJson,
  parseCommand, isLoopbackHost, exposureFor, redactLog
} = require("../desktop/ports.js");
const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
function testTempDir(prefix) {
  // Prefer a workspace-local temp dir: sandboxes may have a tiny/full /tmp.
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
      host: "127.0.0.1", port, path: options.path || "/", method: options.method || "GET",
      headers: options.headers || {}
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.once("error", reject);
    req.end(options.body || "");
  });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("parsers normalize Linux, Windows, macOS and hostile rows", () => {
  const ss = parseSs([
    'tcp LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=42,fd=20))',
    'tcp LISTEN 0 4096 [::]:8080 [::]:* users:(("python3",pid=43,fd=3))',
    'tcp LISTEN 0 4096 0.0.0.0:99999 0.0.0.0:*',
    'garbage'
  ].join("\n"));
  assert.equal(ss.length, 2);
  assert.equal(ss[0].exposure, "localhost");
  assert.equal(ss[1].exposure, "all-interfaces");

  const netstat = parseNetstat("tcp 0 0 127.0.0.1:5173 0.0.0.0:* LISTEN 99/vite");
  assert.equal(netstat[0].process, "vite");
  const lsof = parseLsof("COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnode 123 user 20u IPv4 0 0t0 TCP 127.0.0.1:4000 (LISTEN)");
  assert.equal(lsof[0].pid, 123);
  const windows = parseWindowsJson(JSON.stringify([
    { LocalAddress: "127.0.0.1", LocalPort: 3000, OwningProcess: 7, ProcessName: "node" },
    { LocalAddress: "::", LocalPort: 8080, OwningProcess: 8, ProcessName: "python" }
  ]));
  assert.equal(windows.length, 2);
  assert.equal(isLoopbackHost("localhost"), true);
  assert.equal(isLoopbackHost("192.168.1.2"), false);
  assert.equal(exposureFor("0.0.0.0"), "all-interfaces");
});

test("command policy rejects shell injection and non-dev executables", () => {
  assert.deepEqual(parseCommand('npm run dev -- --port 3000').args, ["run", "dev", "--", "--port", "3000"]);
  assert.throws(() => parseCommand("npm run dev; rm -rf ."), /Shell operators/);
  assert.throws(() => parseCommand("powershell -Command whoami"), /allowlist/);
  assert.equal(redactLog("token=abc Bearer xyz"), "token=[redacted] Bearer [redacted]");
});

test("localhost forward is default and health checks stay local", async () => {
  const upstream = http.createServer((_req, res) => res.end("hello-local"));
  const targetPort = await listen(upstream);
  const manager = new PortManager();
  try {
    const health = await manager.healthCheck({ port: targetPort, protocol: "http" });
    assert.equal(health.ok, true);
    await assert.rejects(() => manager.healthCheck({ host: "192.168.1.10", port: targetPort }), /localhost-only/);
    const forward = await manager.startForward({ targetPort, scope: "localhost" });
    assert.equal(forward.listenHost, "127.0.0.1");
    assert.equal(forward.authRequired, false);
    assert.equal((await request(forward.listenPort)).body, "hello-local");
    await manager.stopForward(forward.id);
    await assert.rejects(() => request(forward.listenPort), /ECONNREFUSED|ECONNRESET/);
  } finally {
    await manager.killSwitch();
    await close(upstream);
  }
});

test("LAN/public gateway requires approval, token, expiry, rate limit, audit and revoke", async () => {
  const upstream = http.createServer((req, res) => {
    res.setHeader("x-seen-auth", req.headers.authorization || "none");
    res.end("gateway-ok");
  });
  const targetPort = await listen(upstream);
  const approvals = [];
  const manager = new PortManager({ confirmAction: async (request) => { approvals.push(request); return true; } });
  try {
    const rendererOnly = new PortManager();
    await assert.rejects(() => rendererOnly.startForward({ targetPort, scope: "lan", approved: true, expiresMinutes: 5 }), /Native main-process approval is unavailable/);
    const denied = new PortManager({ confirmAction: async () => false });
    await assert.rejects(() => denied.startForward({ targetPort, scope: "lan", approved: true, expiresMinutes: 5 }), /denied in native approval/);
    await assert.rejects(() => manager.startForward({ targetPort, scope: "public", expiresMinutes: 61 }), /1–60/);
    const gateway = await manager.startForward({ targetPort, scope: "lan", expiresMinutes: 5 });
    assert.equal(approvals.length, 1);
    assert.equal(approvals[0].action, "start-authenticated-gateway");
    assert.equal(gateway.listenHost, "0.0.0.0");
    assert.equal(gateway.authRequired, true);
    assert.ok(gateway.token.length >= 32);
    assert.equal(JSON.stringify(manager.status()).includes(gateway.token), false);
    assert.equal((await request(gateway.listenPort)).status, 401);
    const ok = await request(gateway.listenPort, { headers: { Authorization: `Bearer ${gateway.token}` } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body, "gateway-ok");
    assert.equal(ok.headers["x-seen-auth"], "none");
    const cookie = await request(gateway.listenPort, { path: `/?agentforge_token=${encodeURIComponent(gateway.token)}` });
    assert.equal(cookie.status, 303);
    assert.match(cookie.headers["set-cookie"][0], /HttpOnly/);
    for (let i = 0; i < 11; i++) await request(gateway.listenPort, { headers: { Authorization: "Bearer wrong-token-value" } });
    assert.equal((await request(gateway.listenPort, { headers: { Authorization: "Bearer wrong-token-value" } })).status, 429);
    assert.ok(manager.status().audit.some((entry) => entry.action === "gateway-auth" && entry.decision === "denied"));
    await manager.stopForward(gateway.id);
    await assert.rejects(() => request(gateway.listenPort, { headers: { Authorization: `Bearer ${gateway.token}` } }), /ECONNREFUSED|ECONNRESET/);
  } finally {
    await manager.killSwitch();
    await close(upstream);
  }
});

test("gateway expiry automatically revokes exposure", async () => {
  const upstream = http.createServer((_req, res) => res.end("ok"));
  const targetPort = await listen(upstream);
  const manager = new PortManager({ confirmAction: async () => true });
  try {
    const gateway = await manager.startForward({ targetPort, scope: "lan", expiresMinutes: 1 });
    const record = manager.forwards.get(gateway.id);
    clearTimeout(record.expiryTimer);
    record.expiresAt = Date.now() - 1;
    assert.equal((await request(gateway.listenPort, { headers: { Authorization: `Bearer ${gateway.token}` } })).status, 410);
    await manager.stopForward(gateway.id, "expired");
    assert.equal(manager.status().forwards.length, 0);
  } finally {
    await manager.killSwitch();
    await close(upstream);
  }
});

test("dev server requires approval, binds localhost env, logs, stops without zombie", async () => {
  const dir = testTempDir("agentforge-ports-");
  fs.writeFileSync(path.join(dir, "server.cjs"), `
    const http = require("node:http");
    const port = Number(process.env.PORT);
    http.createServer((_req,res)=>res.end(process.env.HOST + ":" + port)).listen(port, process.env.HOST, () => console.log("ready token=hidden"));
  `);
  const probe = net.createServer();
  const port = await listen(probe);
  await close(probe);
  const manager = new PortManager({ confirmAction: async () => true });
  try {
    await assert.rejects(() => new PortManager().startDevServer({ command: "node server.cjs", cwd: dir, port, approved: true, workspaceRoots: [dir] }), /Native main-process approval is unavailable/);
    const server = await manager.startDevServer({ name: "Fixture", command: "node server.cjs", cwd: dir, port, workspaceRoots: [dir] });
    let body = "";
    for (let i = 0; i < 40 && !body; i++) {
      try { body = (await request(port)).body; } catch { await sleep(50); }
    }
    assert.equal(body, `127.0.0.1:${port}`);
    const pid = manager.servers.get(server.id).child.pid;
    await manager.killSwitch();
    await sleep(100);
    assert.throws(() => process.kill(pid, 0), /ESRCH/);
    assert.equal(manager.status().servers.length, 0);
    assert.equal(JSON.stringify(manager.status()).includes("hidden"), false);
  } finally {
    await manager.killSwitch();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("SSH tunnel policy is approval, expiry and remote-localhost only", async () => {
  const calls = [];
  const fakeChild = {
    pid: 999999, exitCode: null, killed: false,
    stdout: { on() {} }, stderr: { on() {} },
    once(event, callback) { if (event === "spawn") queueMicrotask(callback); },
    kill() { this.exitCode = 0; this.killed = true; return true; }
  };
  const manager = new PortManager({
    platform: "linux", confirmAction: async () => true,
    spawn: (file, args) => { calls.push([file, args]); return fakeChild; }
  });
  await assert.rejects(() => new PortManager({ platform: "linux", spawn: () => fakeChild })
    .startSshTunnel({ host: "example.com", remotePort: 9000, targetPort: 3000, expiresMinutes: 5, approved: true }),
    /Native main-process approval is unavailable/);
  const tunnel = await manager.startSshTunnel({
    host: "example.com", user: "dev", remotePort: 9000, targetPort: 3000,
    expiresMinutes: 5
  });
  assert.equal(tunnel.scope, "ssh");
  assert.ok(calls[0][1].includes("127.0.0.1:9000:127.0.0.1:3000"));
  assert.equal(calls[0][1].some((arg) => arg.includes("0.0.0.0")), false);
  await manager.killSwitch();
});

test("discovery uses fixed OS commands and reports permission limits honestly", async () => {
  const calls = [];
  const manager = new PortManager({
    platform: "linux",
    execFile: (file, args, _options, callback) => {
      calls.push([file, args]);
      callback(null, 'tcp LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=42,fd=20))\n', "");
    }
  });
  const result = await manager.listListeningPorts();
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["ss", ["-H", "-ltnp"]]]);
  const denied = new PortManager({
    platform: "linux",
    execFile: (_file, _args, _options, callback) => callback(new Error("permission denied"), "", "")
  });
  const failed = await denied.listListeningPorts();
  assert.equal(failed.ok, false);
  assert.match(failed.permissionNote, /administrator\/root/);
});

test("UI and packaging visibly integrate Ports with secure defaults", () => {
  const app = read("app.js"), index = read("index.html"), panel = read("ports-panel.js");
  const preload = read("desktop/preload.js"), main = read("desktop/main.js");
  const sw = read("sw.js"), stage = read("mobile/scripts/stage-web.mjs");
  const pkg = JSON.parse(read("desktop/package.json"));
  for (const text of ['["ports", "Ports"', "ports: renderPorts"]) assert.ok(app.includes(text), text);
  for (const text of ["ports-panel.css", "ports-panel.js"]) assert.ok(index.includes(text), text);
  for (const text of ["Localhost only (safe default)", "Kill switch", "Desktop required for system ports", "native main-process approval"]) {
    assert.ok(panel.includes(text), text);
  }
  assert.equal(panel.includes("approved:"), false, "renderer must not send an approval flag");
  assert.ok(preload.includes("agentforge-ports-start-forward"));
  assert.ok(main.includes("confirmAction: nativeConfirmAction"));
  assert.ok(sw.includes("ports-panel.js"));
  assert.ok(stage.includes("ports-panel.js"));
  assert.ok(pkg.build.files.includes("ports.js"));
  assert.ok(pkg.build.extraResources.some((item) => item.to === "ports-panel.js"));
});
