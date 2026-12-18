import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseCodeCommand, createCodeRunner } = require("../desktop/code-runner.js");
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("nested exec cannot launder blocked commands", () => {
  for (const cmd of [
    "pnpm exec node -e x", "yarn exec node --eval x", "pnpm --filter app exec python -c x",
    "yarn workspace app exec sh -c x", "bundle exec ruby -e x", "bundle exec python -c x",
    "bundle exec sh -c x", "pnpm exec npx cowsay", "pnpm exec ./evil", "yarn exec"
  ]) assert.throws(() => parseCodeCommand(cmd), /blocked/, cmd);
  for (const cmd of ["pnpm exec vitest run", "yarn exec tsc --noEmit",
    "bundle exec rails test", "pnpm exec node script.js", "npm test", "yarn build"]) {
    assert.doesNotThrow(() => parseCodeCommand(cmd), cmd);
  }
});

test("install commands fetching remote code are blocked everywhere", () => {
  for (const cmd of [
    "npm install", "npm ci", "npm --prefix app install lodash", "pnpm add lodash",
    "yarn", "yarn add lodash", "bun install", "cargo install ripgrep", "go install example.com/x",
    "go get example.com/x", "bundle install", "deno install x.ts", "dotnet tool install x",
    "make install"
  ]) assert.throws(() => parseCodeCommand(cmd), /blocked/, cmd);
  for (const cmd of ["npm run build", "pnpm run test", "cargo test", "go test ./...",
    "make test", "dotnet build", "node --test"]) {
    assert.doesNotThrow(() => parseCodeCommand(cmd), cmd);
  }
  // Core must not suggest a command the runner refuses.
  assert.ok(!read("core.js").includes('"npm install"'));
});

test("active slot is held until tree cleanup settles (real process)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentforge-124-"));
  fs.writeFileSync(path.join(dir, "stubborn.js"),
    "process.on('SIGTERM', () => {}); setTimeout(() => {}, 30000);\n");
  const runner = createCodeRunner({ confirmAction: async () => true });
  const running = runner.run({ command: "node stubborn.js", cwd: dir, workspaceRoots: [dir], runId: "slot-1", timeoutMs: 60000 });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(runner.activeCount(), 1);
  assert.equal(runner.cancel("slot-1"), true);
  // During SIGKILL escalation the slot must still be occupied and a
  // same-id run refused, not freed at parent-exit time.
  await assert.rejects(
    runner.run({ command: "node stubborn.js", cwd: dir, workspaceRoots: [dir], runId: "slot-1" }),
    /already running/);
  const result = await running;
  assert.equal(result.cancelled, true);
  assert.equal(runner.activeCount(), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("stopChildProcesses reaps a SIGTERM-ignoring child (real process)", async () => {
  const { trackChildProcess, stopChildProcesses } = require("../desktop/main.js");
  const child = trackChildProcess(spawn(process.execPath,
    ["-e", "process.on('SIGTERM',()=>{}); setTimeout(()=>{},30000);"],
    { detached: true, stdio: "ignore" }));
  await new Promise((r) => setTimeout(r, 300));
  const reaped = await stopChildProcesses();
  assert.equal(reaped, true);
  assert.throws(() => process.kill(child.pid, 0), /ESRCH/);
});

test("reaping edges: EPERM is alive, grace windows, signal await, CSP frame", () => {
  const main = read("desktop/main.js");
  assert.match(main, /error\.code === "EPERM"/);
  assert.match(main, /start the grace window at first observation/);
  assert.match(main, /process\.on\("SIGTERM", handleSignal\)/);
  assert.match(main, /await Promise\.race/);
  const ports = read("desktop/ports.js");
  assert.match(ports, /_agentForgeExitedAt/);
  assert.match(ports, /stop-timeout/);
  assert.ok(!ports.includes("poll.unref"));
  const html = read("index.html");
  assert.match(html, /frame-src https: http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/);
  assert.ok(!html.includes("frame-ancestors"), "frame-ancestors moved to HTTP header (1.2.15), meta ignores it");
  assert.ok(!/frame-src[^"]*http:(?![/])/.test(html), "no bare http: frame source");
});
