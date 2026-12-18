/* MiniMax-lesson regression tests (2026-12-17 audit).
   Grading, honestly:
   - REAL: spawns real processes / real filesystem / real PNG bytes.
   - STATIC: source-text contracts only; they cannot prove runtime
     behaviour (computed styles, focus, overflow need the Chromium e2e
     in tests/e2e/, and Windows taskkill/NSIS paths need a Windows host).
   - TODO: known defects reproduced by these tests; they run and report
     as todo instead of failing the suite until the fix lands.
   Windows note: process-group tests are POSIX-only. On win32 the
   taskkill /T path in ports.js is NOT exercised by this file. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const { PortManager } = require("../desktop/ports.js");
const { validateScopedPath, createControlService } = require("../desktop/control.js");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => {
  try { process.kill(pid, 0); } catch { return false; }
  // A zombie has exited and only awaits reaping by init; it is not a
  // running orphan. kill(pid, 0) alone cannot tell the difference.
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0] !== "Z";
  } catch { return true; }
};
async function waitFor(fn, ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await fn()) return true; await sleep(50); }
  return false;
}
function tempDir(prefix) {
  const base = path.join(root, ".test-tmp");
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}
/* Dev-server fixture: parent spawns a grandchild that inherits the
   stdout pipe (the classic pipe-hang / orphan shape). Both write pid
   files so the test can verify death by pid, not by mock flags. */
function writeTreeFixture(dir, parentExtra) {
  fs.writeFileSync(path.join(dir, "grandchild.cjs"),
    `require("fs").writeFileSync(${JSON.stringify(path.join(dir, "gc.pid"))}, String(process.pid));\n` +
    `console.log("grandchild up");\nsetInterval(() => {}, 1000);\n`);
  fs.writeFileSync(path.join(dir, "parent.cjs"),
    `const { spawn } = require("node:child_process");\n` +
    `spawn(process.execPath, [${JSON.stringify(path.join(dir, "grandchild.cjs"))}], { stdio: "inherit" });\n` +
    `require("fs").writeFileSync(${JSON.stringify(path.join(dir, "parent.pid"))}, String(process.pid));\n` +
    parentExtra + "\n");
}
async function startTree(manager, dir) {
  const server = await manager.startDevServer({ name: "Tree fixture", command: "node parent.cjs", cwd: dir, port: 0, workspaceRoots: [dir] });
  assert.ok(await waitFor(() => fs.existsSync(path.join(dir, "gc.pid"))), "grandchild started");
  return {
    server,
    parentPid: Number(fs.readFileSync(path.join(dir, "parent.pid"), "utf8")),
    grandchildPid: Number(fs.readFileSync(path.join(dir, "gc.pid"), "utf8"))
  };
}
function forceKill(pid) { if (pid && alive(pid)) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } } }

test("REAL: stopping a dev server kills the whole process group incl. pipe-holding grandchild, without hanging",
  { skip: process.platform === "win32" ? "POSIX process groups; win32 taskkill path untested here" : false, timeout: 60000 },
  async () => {
    const dir = tempDir("af-tree-");
    const manager = new PortManager({ confirmAction: async () => true });
    let pids = {};
    try {
      writeTreeFixture(dir, "setInterval(() => {}, 1000);");
      pids = await startTree(manager, dir);
      assert.ok(alive(pids.parentPid) && alive(pids.grandchildPid));
      const started = Date.now();
      await manager.stopDevServer(pids.server.id);
      assert.ok(Date.now() - started < 15000, "stop must not hang on the grandchild pipe");
      assert.ok(await waitFor(() => !alive(pids.parentPid) && !alive(pids.grandchildPid)),
        "parent and grandchild both dead (no zombie/orphan)");
      assert.equal(manager.status().servers.length, 0);
    } finally {
      await manager.killSwitch().catch(() => {});
      forceKill(pids.parentPid); forceKill(pids.grandchildPid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("REAL: SIGTERM-ignoring dev-server tree escalates to SIGKILL",
  { skip: process.platform === "win32" ? "POSIX signals; win32 taskkill /F path untested here" : false, timeout: 60000 },
  async () => {
    const dir = tempDir("af-stubborn-");
    const manager = new PortManager({ confirmAction: async () => true });
    let pids = {};
    try {
      writeTreeFixture(dir, "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);");
      // Grandchild must ignore SIGTERM too, or the group SIGTERM kills it alone.
      fs.writeFileSync(path.join(dir, "grandchild.cjs"),
        `process.on("SIGTERM", () => {});\n` +
        `require("fs").writeFileSync(${JSON.stringify(path.join(dir, "gc.pid"))}, String(process.pid));\nsetInterval(() => {}, 1000);\n`);
      pids = await startTree(manager, dir);
      const started = Date.now();
      await manager.killSwitch();
      const elapsed = Date.now() - started;
      assert.ok(await waitFor(() => !alive(pids.parentPid) && !alive(pids.grandchildPid)),
        "SIGKILL escalation reaped the stubborn tree");
      assert.ok(elapsed >= 2000, `escalation delay actually elapsed (${elapsed}ms), not a lucky SIGTERM`);
      assert.ok(elapsed < 20000, `stop stayed bounded (${elapsed}ms)`);
    } finally {
      await manager.killSwitch().catch(() => {});
      forceKill(pids.parentPid); forceKill(pids.grandchildPid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("REAL: grandchild orphaned by parent self-exit is reaped by killSwitch",
  { skip: process.platform === "win32" ? "POSIX process groups" : false, timeout: 60000 },
  async () => {
    const dir = tempDir("af-orphan-");
    const manager = new PortManager({ confirmAction: async () => true });
    let pids = {};
    try {
      writeTreeFixture(dir, "setTimeout(() => process.exit(0), 200);");
      pids = await startTree(manager, dir);
      assert.ok(await waitFor(() => !alive(pids.parentPid)), "parent exited on its own");
      assert.ok(alive(pids.grandchildPid), "grandchild still running, holding the pipe");
      await manager.killSwitch();
      assert.ok(await waitFor(() => !alive(pids.grandchildPid), 3000),
        "killSwitch must reap the orphaned grandchild");
    } finally {
      await manager.killSwitch().catch(() => {});
      forceKill(pids.parentPid); forceKill(pids.grandchildPid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("REAL adversarial: concurrent double-stop + killSwitch neither hang nor leave a zombie",
  { skip: process.platform === "win32" ? "POSIX process groups" : false, timeout: 60000 },
  async () => {
    const dir = tempDir("af-double-stop-");
    const manager = new PortManager({ confirmAction: async () => true });
    let pids = {};
    try {
      writeTreeFixture(dir, "setInterval(() => {}, 1000);");
      pids = await startTree(manager, dir);
      const results = await Promise.allSettled([
        manager.stopDevServer(pids.server.id),
        manager.stopDevServer(pids.server.id),
        manager.killSwitch()
      ]);
      assert.ok(results.some((r) => r.status === "fulfilled"), "at least one stop path succeeds");
      assert.ok(await waitFor(() => !alive(pids.parentPid) && !alive(pids.grandchildPid)),
        "tree dead after racing stops");
      assert.equal(manager.status().servers.length, 0);
    } finally {
      await manager.killSwitch().catch(() => {});
      forceKill(pids.parentPid); forceKill(pids.grandchildPid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("REAL adversarial: killSwitch during a pending native approval invalidates that approval",
  { timeout: 60000 }, async () => {
    const dir = tempDir("af-pending-approval-");
    let releaseApproval;
    const manager = new PortManager({
      confirmAction: () => new Promise((resolve) => { releaseApproval = () => resolve(true); })
    });
    try {
      fs.writeFileSync(path.join(dir, "parent.cjs"), "setInterval(() => {}, 1000);\n");
      const pending = manager.startDevServer({ name: "Pending", command: "node parent.cjs", cwd: dir, port: 0, workspaceRoots: [dir] });
      await sleep(100);
      await manager.killSwitch();
      releaseApproval(); // user approves only after the kill switch fired
      await assert.rejects(pending, /denied|invalidated/i,
        "a stale approval must never start a server after killSwitch");
      assert.equal(manager.status().servers.length, 0);
    } finally {
      await manager.killSwitch().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("REAL: desktop main trackChildProcess/stopChildProcesses reaps a real child",
  { skip: process.platform === "win32" ? "POSIX signals" : false, timeout: 60000 }, async () => {
    const main = require("../desktop/main.js");
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    try {
      main.trackChildProcess(child);
      await sleep(200);
      main.stopChildProcesses();
      assert.ok(await waitFor(() => !alive(child.pid)), "tracked child dead after stopChildProcesses");
    } finally { forceKill(child.pid); }
  });

test("REAL: stopChildProcesses SIGKILL escalation reaps SIGTERM-ignoring children",
  { skip: process.platform === "win32" ? "POSIX signals" : false, timeout: 60000 }, async () => {
    const dir = tempDir("af-main-stubborn-");
    const ready = path.join(dir, "ready");
    const main = require("../desktop/main.js");
    const child = spawn(process.execPath, ["-e",
      `process.on("SIGTERM", () => {}); require("fs").writeFileSync(${JSON.stringify(ready)}, "1"); setInterval(() => {}, 1000);`
    ], { stdio: "ignore" });
    try {
      main.trackChildProcess(child);
      assert.ok(await waitFor(() => fs.existsSync(ready)), "child installed its SIGTERM handler");
      main.stopChildProcesses();
      assert.ok(await waitFor(() => !alive(child.pid), 6000),
        "SIGTERM-ignoring child must be SIGKILLed by the escalation timer");
    } finally { forceKill(child.pid); fs.rmSync(dir, { recursive: true, force: true }); }
  });

test("REAL: scoped-path guard rejects sibling-prefix, dot-dot and nested-symlink escapes", () => {
  const base = tempDir("af-scope-");
  const rootDir = path.join(base, "root");
  const sibling = path.join(base, "root-evil");
  const outside = path.join(base, "outside");
  fs.mkdirSync(rootDir); fs.mkdirSync(sibling); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.txt"), "x");
  try {
    assert.throws(() => validateScopedPath(path.join(sibling, "x.txt"), [rootDir]), /outside/,
      "sibling sharing a name prefix is not inside the root");
    assert.throws(() => validateScopedPath(path.join(rootDir, "..", "outside", "secret.txt"), [rootDir]), /outside/);
    fs.symlinkSync(outside, path.join(rootDir, "link"));
    assert.throws(() => validateScopedPath(path.join(rootDir, "link", "new.txt"), [rootDir], { write: true }), /outside/,
      "writing a new file through a symlinked dir still resolves outside");
    assert.equal(validateScopedPath(path.join(rootDir, "ok.txt"), [rootDir]), path.join(rootDir, "ok.txt"));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("STATIC: CSP forbids inline styles and no shipped JS/HTML uses style attributes (bars must use CSSOM)",
  () => {
    const html = read("index.html");
    assert.match(html, /style-src 'self'/);
    assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
    // A style="width:37%" attribute (e.g. via innerHTML) is dropped by
    // this CSP and the bar renders at 100% — the GameBoostForge lesson.
    for (const file of fs.readdirSync(root).filter((f) => /\.(js|html)$/.test(f))) {
      assert.doesNotMatch(read(file), /style\s*=\s*["']/, `${file} must not emit inline style attributes`);
    }
    const app = read("app.js");
    assert.match(app, /style\.transform = `scaleX\(/, "progress/usage bars scale via CSSOM transform");
    assert.doesNotMatch(app, /style\.width\s*=\s*`[^`]*%/, "no percentage-width bar that CSP could freeze");
  });

/* Minimal PNG alpha decoder (8-bit RGBA, the shipped icon format) so
   icon framing is verified from real pixels, not file names. */
function pngAlpha(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.readUInt32BE(0), 0x89504e47, `${file} is a PNG`);
  let offset = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (offset < data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString("ascii", offset + 4, offset + 8);
    const chunk = data.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4);
      bitDepth = chunk[8]; colorType = chunk[9];
    } else if (type === "IDAT") idat.push(chunk);
    offset += 12 + length;
  }
  assert.equal(bitDepth, 8); assert.equal(colorType, 6, "expected RGBA icon");
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const alpha = new Uint8Array(width * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? line[x - 4] : 0, b = prev[x], c = x >= 4 ? prev[x - 4] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = (line[x] + predictor) & 0xff;
    }
    for (let x = 0; x < width; x++) alpha[y * width + x] = line[x * 4 + 3];
    prev = line;
  }
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (alpha[y * width + x] > 8) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return { width, height, alpha, bbox: { minX, minY, maxX, maxY } };
}

test("REAL pixels: desktop/web icons are uncropped, centred, transparent-cornered; maskable is full-bleed", () => {
  for (const name of ["icon-192.png", "icon-512.png", "apple-touch-icon.png"]) {
    const icon = pngAlpha(path.join(root, name));
    assert.equal(icon.width, icon.height, `${name} square`);
    const { minX, minY, maxX, maxY } = icon.bbox;
    assert.ok(minX >= icon.width * 0.02 && minY >= icon.height * 0.02 &&
      maxX <= icon.width * 0.98 && maxY <= icon.height * 0.98,
      `${name} content keeps a margin so masks cannot crop it (bbox ${minX},${minY}-${maxX},${maxY}/${icon.width})`);
    assert.ok(Math.abs((minX + maxX) / 2 - icon.width / 2) <= icon.width * 0.03, `${name} centred horizontally`);
    assert.ok(Math.abs((minY + maxY) / 2 - icon.height / 2) <= icon.height * 0.03, `${name} centred vertically`);
    assert.equal(icon.alpha[0], 0, `${name} transparent corner (no white/off-white surround)`);
  }
  const maskable = pngAlpha(path.join(root, "icon-maskable-512.png"));
  assert.equal(maskable.width, 512);
  for (const corner of [0, 511, 511 * 512, 512 * 512 - 1]) {
    assert.equal(maskable.alpha[corner], 255, "maskable icon is full-bleed so launcher masks show no transparent gaps");
  }
});

test("REAL read-back: every desktop package file/extraResource exists; Windows and Linux targets both declared", () => {
  const pkg = JSON.parse(read("desktop/package.json"));
  for (const file of pkg.build.files) {
    assert.ok(fs.existsSync(path.join(root, "desktop", file)), `desktop/${file} exists`);
  }
  for (const entry of pkg.build.extraResources) {
    assert.ok(fs.existsSync(path.resolve(root, "desktop", entry.from)), `extraResource ${entry.from} exists`);
  }
  assert.ok(pkg.build.win && pkg.build.linux, "both Windows and Linux desktop targets declared");
  assert.ok(fs.existsSync(path.resolve(root, "desktop", pkg.build.win.icon)), "windows icon exists");
  assert.ok(fs.existsSync(path.resolve(root, "desktop", pkg.build.linux.icon)), "linux icon exists");
});

test("STATIC: desktop timers are unref'd or cleared on quit; exit prompt is double-open guarded", () => {
  const ports = read("desktop/ports.js");
  assert.match(ports, /expiryTimer\.unref/, "gateway expiry timer cannot keep the app alive");
  assert.doesNotMatch(ports, /poll\.unref/, "bounded stop poll is a safety timer: no unref (permanent-test law), cleared on finish");
  assert.match(ports, /clearInterval\(timer\)/, "health timers cleared by killSwitch");
  const main = read("desktop/main.js");
  assert.doesNotMatch(main, /timer\.unref\(\)/, "safety escalation timer must not be unref'd");
  assert.match(main, /before-quit[\s\S]*killSwitch/, "quit path stops managed servers/tunnels");
  const app = read("app.js");
  assert.match(app, /if \(exitPromptOpen\) return "handled";/, "double close/Back cannot stack exit prompts");
  assert.match(app, /codeDirtyFiles\(\)\.length/, "exit prompt warns about dirty Code Studio drafts");
  assert.match(app, /activeRun/, "exit prompt warns about a running agent");
});

test("UNIT (not Windows-tested): win32 tree kill uses taskkill /T, force adds /F, even after parent exit", () => {
  const calls = [];
  const fakeSpawn = (file, args, opts) => {
    calls.push({ file, args, opts });
    return { once() {}, pid: 999001 };
  };
  const manager = new PortManager({ platform: "win32", spawn: fakeSpawn, confirmAction: async () => true });
  manager.killChildTree({ pid: 4242, exitCode: null }, false);
  manager.killChildTree({ pid: 4242, exitCode: 0 }, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].file, "taskkill.exe");
  assert.deepEqual(calls[0].args, ["/PID", "4242", "/T"]);
  assert.deepEqual(calls[1].args, ["/PID", "4242", "/T", "/F"]);
  assert.equal(calls[0].opts.shell, false);
});

test("UNIT: window size clamps to work area for 150/200% DPI small displays", () => {
  const main = require("../desktop/main.js");
  assert.deepEqual(main.windowSizeForWorkArea({ width: 1920, height: 1040 }),
    { width: 1280, height: 860, minWidth: 900, minHeight: 640 });
  // 1366x768 at 200% scaling -> ~683x384 DIP work area.
  const small = main.windowSizeForWorkArea({ width: 683, height: 360 });
  assert.ok(small.width <= 683 && small.minWidth <= 683, "width/minWidth inside work area");
  assert.ok(small.height <= 360 && small.minHeight <= 360, "height/minHeight inside work area");
});

test("REAL: dev-server cwd accepts long non-ASCII paths, rejects Windows system folders", () => {
  const base = tempDir("af-paths-");
  const deep = path.join(base, "پروژه-کاربر-üñïçødé", "a".repeat(60), "b".repeat(60), "c".repeat(60));
  fs.mkdirSync(deep, { recursive: true });
  try {
    const manager = new PortManager({ confirmAction: async () => true });
    assert.equal(manager.validateCwd(deep, [deep]), path.resolve(deep));
    const win = new PortManager({ platform: "win32", confirmAction: async () => true });
    assert.throws(() => win.validateCwd("C:\\Windows\\System32"), /system folder/);
    assert.throws(() => win.validateCwd("C:\\Program Files\\AgentForge"), /system folder/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test("REAL: control emergencyStop tree-kills a SIGTERM-ignoring helper and its grandchild",
  { skip: process.platform === "win32" ? "POSIX process groups; win32 taskkill path untested here" : false, timeout: 60000 },
  async () => {
    const dir = tempDir("af-control-tree-");
    const gcPidFile = path.join(dir, "gc.pid");
    // Parent + grandchild both ignore SIGTERM: only the emergency
    // stop's forced (SIGKILL) tree escalation can reap them. The
    // child is spawned detached, as runHelper/launch_app now do, so
    // it leads the process group the tree kill signals.
    const child = spawn(process.execPath, ["-e",
      `process.on("SIGTERM", () => {});` +
      `const { spawn } = require("node:child_process");` +
      `spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); require('fs').writeFileSync(" + ${JSON.stringify(JSON.stringify(gcPidFile))} + ", String(process.pid)); setInterval(() => {}, 1000);"], { stdio: "ignore" });` +
      `setInterval(() => {}, 1000);`
    ], { stdio: "ignore", detached: true });
    let grandchildPid = 0;
    try {
      assert.ok(await waitFor(() => fs.existsSync(gcPidFile)), "grandchild started");
      grandchildPid = Number(fs.readFileSync(gcPidFile, "utf8"));
      assert.ok(alive(child.pid) && alive(grandchildPid));
      const service = createControlService({ platform: process.platform });
      service._children.add(child);
      const started = Date.now();
      service.emergencyStop("test");
      assert.ok(await waitFor(() => !alive(child.pid) && !alive(grandchildPid), 6000),
        "emergencyStop must reap the whole SIGTERM-ignoring tree");
      assert.ok(Date.now() - started >= 700,
        "forced escalation delay actually elapsed, not a lucky SIGTERM");
      assert.equal(service._children.size, 0, "snapshot removed after escalation");
    } finally {
      forceKill(child.pid); forceKill(grandchildPid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test("STATIC: exit dialog focuses Stay, Escape dismisses as Stay, focus is trapped and returned", () => {
  const app = read("app.js");
  assert.match(app, /dataset\.safeChoice = "true"/, "first (safe) choice marked");
  assert.match(app, /initialFocus: safeButton/, "safe choice receives initial focus, not the close button");
  assert.match(app, /onDismiss: \(\) => \{ exitPromptOpen = false; \}/,
    "Escape/backdrop dismissal clears the exit-prompt flag (Escape = Stay, prompt can reopen)");
  assert.match(app, /if \(!acted && onDismiss\) onDismiss\(\);/,
    "dismissal callback fires only when no explicit choice was clicked");
  assert.match(app, /index === -1[\s\S]*data-safe-choice/,
    "Tab trap pulls escaped focus back to the safe choice");
  assert.match(app, /previouslyFocused !== document\.body[\s\S]*returnTarget\.focus\(\)/,
    "focus returns to the element focused before the dialog");
  const control = read("desktop/control.js");
  assert.match(control, /detached: platform !== "win32"/,
    "control helpers/launch lead a POSIX process group for tree kill");
  assert.doesNotMatch(control, /timer\.unref\(\)/,
    "control SIGKILL escalation timer must not be unref'd");
  const main = read("desktop/main.js");
  assert.match(main, /before-quit[\s\S]*Promise\.race\([\s\S]*killSwitch|before-quit[\s\S]*jobs\.push\(portManager\.killSwitch/,
    "quit waits (bounded) for killSwitch instead of abandoning escalation");
});
