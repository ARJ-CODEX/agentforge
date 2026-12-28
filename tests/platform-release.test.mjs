/* Platform + release audit (sections 2+3+8).
   Honesty labels: process/filesystem/bridge tests below run for real
   on this host (Linux, loopback). Windows behavior is SIMULATED
   (pure path/helper logic) — not a real Windows run. Android checks
   are static manifest/config assertions — not a real phone run. */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const readJson = (f) => JSON.parse(read(f));
function testTempDir(prefix) {
  const base = path.join(process.cwd(), ".test-tmp");
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}
const waitExit = (child, ms = 8000) => Promise.race([
  new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal }))),
  new Promise((_, reject) => setTimeout(() => reject(new Error("child did not exit")), ms))
]);

test("emergency stop kills a REAL child process and blocks further actions", async () => {
  const { createControlService } = require("../desktop/control.js");
  const service = createControlService({
    platform: process.platform, env: {}, emit: () => {},
    confirmAction: async () => true,
    spawn: () => { throw new Error("not used"); }
  });
  service.configure({ enabled: true, mode: "full", roots: [] });
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  service._children.add(child);
  const exited = waitExit(child);
  service.emergencyStop("test-real-process");
  const { signal } = await exited;
  assert.ok(signal || child.exitCode !== null, "real child terminated");
  assert.equal(service.status().enabled, false);
  await assert.rejects(service.execute({ scope: "browser", action: "tabs", approved: true }), /disabled|Emergency/);
});

test("code-runner cancelAll stops a REAL running command (emergency path)", async () => {
  const { createCodeRunner } = require("../desktop/code-runner.js");
  const dir = testTempDir("agentforge-cancelall-");
  try {
    fs.writeFileSync(path.join(dir, "sleep.js"), "setInterval(() => {}, 1000);\n");
    const runner = createCodeRunner({ confirmAction: async () => true });
    const running = runner.run({ command: "node sleep.js", cwd: dir, workspaceRoots: [dir], runId: "emergency-1", timeoutMs: 60000 });
    // Give the child a moment to actually spawn.
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(runner.activeCount(), 1);
    assert.equal(runner.cancelAll(), 1);
    const result = await running;
    assert.equal(result.cancelled, true);
    assert.equal(runner.activeCount(), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("workspace fs: write/read-back inside root, outside write refused, no temp litter", async () => {
  const { createControlService } = require("../desktop/control.js");
  const root = testTempDir("agentforge-ws-");
  const outside = testTempDir("agentforge-ws-out-");
  try {
    const service = createControlService({
      platform: process.platform, env: {}, emit: () => {},
      confirmAction: async () => true, spawn: () => { throw new Error("not used"); }
    });
    service.configure({ enabled: true, mode: "full", roots: [root] });
    const target = path.join(root, "sub", "note.txt");
    await service.execute({ scope: "computer", action: "file_write", args: { path: target, text: "hello workspace" }, approved: true });
    assert.equal(fs.readFileSync(target, "utf8"), "hello workspace");
    const back = await service.execute({ scope: "computer", action: "file_read", args: { path: target }, approved: true });
    assert.equal(back.result.text, "hello workspace");
    await assert.rejects(
      service.execute({ scope: "computer", action: "file_write", args: { path: path.join(outside, "evil.txt"), text: "x" }, approved: true }),
      /outside/);
    assert.equal(fs.existsSync(path.join(outside, "evil.txt")), false);
    const litter = fs.readdirSync(path.join(root, "sub")).filter((n) => n.includes("agentforge-tmp"));
    assert.deepEqual(litter, []);
    // Empty roots fail closed for writes.
    service.configure({ enabled: true, mode: "full", roots: [] });
    await assert.rejects(
      service.execute({ scope: "computer", action: "file_write", args: { path: target, text: "y" }, approved: true }),
      /outside|root|scope/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("SIMULATION (not real Windows): windows alias + helper-command logic", () => {
  const { hasWindowsAlias, parseCodeCommand } = require("../desktop/code-runner.js");
  const { helperCommand } = require("../desktop/control.js");
  assert.equal(hasWindowsAlias("C:\\proj\\file.txt:stream"), true); // ADS
  assert.equal(hasWindowsAlias("C:\\proj\\CON.txt"), true); // device name
  assert.equal(hasWindowsAlias("C:\\proj\\file.txt "), true); // trailing space alias
  assert.equal(hasWindowsAlias("\\\\?\\C:\\proj\\file.txt"), true); // extended path
  assert.equal(hasWindowsAlias("C:\\proj\\src\\app.js"), false);
  assert.equal(parseCodeCommand("node.exe --version").name, "node");
  const win = helperCommand("win32", {}, "key", { key: "Enter" });
  assert.ok(win && /powershell/i.test(win.file));
  assert.equal(helperCommand("win32", {}, "key", { key: "Meta" }), null);
});

test("WASM: corrupt/missing module falls back to null, JS stays authoritative", async () => {
  // Fresh require: rust-core caches exports once loaded in other files;
  // each test file runs in its own process, so this instance is clean.
  const Rust = require("../rust-core.js");
  assert.equal(Rust.ready(), false);
  assert.equal(await Rust.load(new Uint8Array([0, 1, 2, 3])), false);
  assert.equal(await Rust.load(null), false);
  assert.equal(Rust.ready(), false);
  assert.equal(Rust.globMatch("*", "x"), null);
  assert.equal(Rust.redact("anything"), null);
});

test("companion bridge: disconnect revokes tokens, expiry and malformed requests fail closed", async () => {
  const bridge = require("../desktop/main.js");
  const code = "EFGH3456";
  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  const port = 47851;
  const base = `http://127.0.0.1:${port}`;
  const start = () => bridge.startBridge({
    hostMode: "localhost", port, codeHash,
    scopes: ["status", "tasks"], expiresAt: Date.now() + 600000
  });
  await start();
  try {
    // Malformed JSON and unknown endpoint are errors, not crashes.
    const malformed = await fetch(`${base}/v1/pairing/requests`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json"
    });
    assert.equal(malformed.status, 400);
    const unknown = await fetch(`${base}/v1/nope`);
    assert.equal(unknown.status, 404);
    // Pair for real over loopback.
    const pairing = await fetch(`${base}/v1/pairing/requests`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceName: "Phone", code, scopes: ["status", "tasks"] })
    });
    assert.equal(pairing.status, 202);
    const request = await pairing.json();
    bridge.approvePairing(request.id, true);
    const collected = await (await fetch(`${base}/v1/pairing/requests/${request.id}`, {
      headers: { "x-agentforge-pairing-code": code }
    })).json();
    assert.ok(collected.token);
    const auth = { Authorization: `Bearer ${collected.token}` };
    assert.equal((await fetch(`${base}/v1/status`, { headers: auth })).status, 200);
    // Expired token is refused and pruned.
    for (const record of bridge._bridge.tokens.values()) record.expiresAt = Date.now() - 1;
    assert.equal((await fetch(`${base}/v1/status`, { headers: auth })).status, 401);
    assert.equal(bridge._bridge.tokens.size, 0);
  } finally {
    await bridge.stopBridge({ clearTokens: true });
  }
  // After disconnect the port refuses connections.
  await assert.rejects(fetch(`${base}/v1/status`));
  assert.equal(bridge.publicBridgeStatus().running, false);
});

test("Android (static, not a real phone): least-privilege manifest + version sync", () => {
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  const permissions = [...manifest.matchAll(/uses-permission android:name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(permissions, ["android.permission.INTERNET"]);
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  const cap = readJson("mobile/capacitor.config.json");
  assert.equal(cap.server.cleartext, false);
  assert.equal(cap.android.allowMixedContent, false);
  const version = readJson("desktop/package.json").version;
  assert.equal(readJson("mobile/package.json").version, version);
  const gradle = read("mobile/android/app/build.gradle");
  assert.ok(gradle.includes(`versionName "${version}"`), "gradle versionName synced");
  const expectedCode = Number(version.replaceAll(".", ""));
  assert.ok(gradle.includes(`versionCode ${expectedCode}`), "gradle versionCode synced");
});

test("release sync: changelog top release, lockfile, bridge version agree", () => {
  const version = readJson("desktop/package.json").version;
  const lock = readJson("desktop/package-lock.json");
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  const changelog = read("CHANGELOG.md");
  const released = changelog.match(/^## (\d+\.\d+\.\d+) /m);
  assert.ok(released, "changelog has a released section");
  assert.equal(released[1], version);
  assert.match(changelog, /^## Unreleased/m);
  const main = read("desktop/main.js");
  assert.doesNotMatch(main, /version: "1\.2\.7"/);
  assert.match(main, /require\("\.\/package\.json"\)\.version/);
  assert.ok(read("release/RELEASE_NOTES.md").includes(version));
  assert.ok(read("docs/RELEASE_POLICY.md").includes("Tests gate"));
});

test("CI: tests gate builds, checksums+build-info emitted, signing ready but not faked", () => {
  const desktop = readJson("desktop/package.json");
  assert.match(desktop.scripts["dist:win"], /electron-builder --win/);
  assert.match(desktop.scripts["dist:linux"], /electron-builder --linux/);
  assert.ok(desktop.devDependencies.electron && desktop.devDependencies["electron-builder"]);
  assert.equal(desktop.build.win.signAndEditExecutable, true);
  assert.deepEqual(desktop.build.win.signtoolOptions.signingHashAlgorithms, ["sha256"]);
  assert.equal(desktop.build.forceCodeSigning, false); // unsigned builds stay honest, not forced/faked
  for (const [file, buildStep] of [
    [".github/workflows/windows.yml", "dist:win"],
    [".github/workflows/linux.yml", "dist:linux"],
    [".github/workflows/android.yml", "assembleDebug"]
  ]) {
    const yml = read(file);
    const testAt = yml.indexOf("node --test tests/");
    const buildAt = yml.indexOf(buildStep);
    assert.ok(testAt >= 0 && buildAt > testAt, `${file}: tests run before build`);
    assert.match(yml, /SHA256SUMS/, file);
    assert.match(yml, /BUILD-INFO\.txt/, file);
    assert.doesNotMatch(yml, /BEGIN (RSA |EC )?PRIVATE KEY|-----BEGIN CERTIFICATE-----/, file);
  }
  const win = read(".github/workflows/windows.yml");
  assert.match(win, /CSC_LINK: \$\{\{ secrets\.CSC_LINK \}\}/);
  assert.match(win, /CSC_KEY_PASSWORD: \$\{\{ secrets\.CSC_KEY_PASSWORD \}\}/);
  const linux = read(".github/workflows/linux.yml");
  assert.match(linux, /LINUX_GPG_PRIVATE_KEY: \$\{\{ secrets\.LINUX_GPG_PRIVATE_KEY \}\}/);
  assert.match(linux, /SHA256SUMS\.asc/);
  // No signing material committed anywhere in the repo roots we ship.
  for (const name of fs.readdirSync(new URL("..", import.meta.url))) {
    assert.doesNotMatch(name, /\.(pfx|p12|keystore|jks|pem|key)$/i, name);
  }
});

test("published SHA256SUMS verifies against the actual release files", (t) => {
  const sumsUrl = new URL("../release/SHA256SUMS", import.meta.url);
  if (!fs.existsSync(sumsUrl)) {
    t.skip("release/ holds notes only in source; built assets and SHA256SUMS are produced per release");
    return;
  }
  const sums = fs.readFileSync(sumsUrl, "utf8").trim().split("\n");
  assert.ok(sums.length >= 5);
  for (const line of sums) {
    const [hash, name] = line.trim().split(/\s+/);
    const data = fs.readFileSync(new URL("../release/" + name, import.meta.url));
    assert.equal(crypto.createHash("sha256").update(data).digest("hex"), hash, name);
  }
});
