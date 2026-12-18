import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseCodeCommand, validatePathArgs, cleanEnv } = require("../desktop/code-runner.js");
const { createControlService, validateScopedPath } = require("../desktop/control.js");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af56-ws-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "af56-out-"));
  fs.symlinkSync(outside, path.join(root, "link"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "app.js"), "");
  fs.writeFileSync(path.join(outside, "s.js"), "");
  return { root, outside };
}
const check = (root) => (c) => validatePathArgs(parseCodeCommand(c), root, [root]);

test("path args: symlinked parent cannot escape, existing or not", () => {
  const { root } = fixture(); const t = check(root);
  for (const c of ["node link/s.js", "node link/new.js", "npm --prefix link/sub test",
    "php -d auto_prepend_file=link/s.js app.php", "gradle -Ilink/init.gradle build",
    "ruby -Ilink app.rb", "java -cplink Main", "node ../outside.js",
    "npm --script-shell=link/sh test", "cargo build --config build.rustc-wrapper=link/wrap"])
    assert.throws(() => t(c), /outside|blocked/i, c);
  for (const c of ["node src/app.js", "npm test", "npm run build", "git log --oneline",
    "git show HEAD:src/app.js", "pytest -p no:cacheprovider", "make -C. test",
    "node --test", "cargo test", "go test ./..."])
    assert.doesNotThrow(() => t(c), c);
});

test("publish/config/account subcommands and plugin loading blocked", () => {
  for (const c of ["npm publish", "npm config set registry https://example.invalid",
    "npm explore pkg", "npm version patch", "npm audit fix", "pnpm publish",
    "yarn global add x", "cargo publish", "go env -w GOPROXY=off",
    "dotnet nuget push pkg.nupkg", "pytest -p someplugin", "bundle config set x y"])
    assert.throws(() => parseCodeCommand(c), /blocked/i, c);
  for (const c of ["npm test", "cargo build", "go env GOPATH", "dotnet build",
    "bundle exec rake test", "pytest -q"])
    assert.doesNotThrow(() => parseCodeCommand(c), c);
});

test("secret segments: .git/.envrc blocked in runner and control", () => {
  const { root } = fixture();
  assert.throws(() => parseCodeCommand("node .git/config"));
  assert.throws(() => parseCodeCommand("node .envrc"));
  for (const name of [".npmrc", ".envrc", "id_ecdsa", "cert.p12", ".git-credentials"]) {
    fs.writeFileSync(path.join(root, name), "x");
    assert.throws(() => validateScopedPath(path.join(root, name), [root]), /Secret/i, name);
  }
  fs.writeFileSync(path.join(root, "notes.txt"), "x");
  assert.doesNotThrow(() => validateScopedPath(path.join(root, "notes.txt"), [root]));
});

test("cleanEnv strips relative PATH entries and COMSPEC/PATHEXT", () => {
  const env = cleanEnv({ PATH: ".:bin:/usr/bin:/bin", COMSPEC: "x", PATHEXT: ".EXE" });
  assert.equal(env.PATH, "/usr/bin:/bin");
  assert.equal(env.COMSPEC, undefined);
  assert.equal(env.PATHEXT, undefined);
  const win = cleanEnv({ PATH: ".;C:\\Windows\\System32" });
  assert.equal(win.PATH, "C:\\Windows\\System32");
});

test("disabling control (or downgrading to plan) kills in-flight helpers", async () => {
  for (const stop of ["disable", "plan"]) {
    const killed = [];
    const child = { pid: 999999, kill: (s) => killed.push(s), once: () => {},
      stdout: { on: () => {} }, stderr: { on: () => {} } };
    const svc = createControlService({ platform: "linux", env: { DISPLAY: ":0" },
      confirmAction: async () => true, spawn: () => child });
    svc.configure({ enabled: true, mode: "full", roots: [] });
    const pending = svc.execute({ scope: "computer", action: "mouse_move", args: { x: 1, y: 2 } })
      .catch(() => {});
    await new Promise((r) => setTimeout(r, 30));
    if (stop === "disable") svc.configure({ enabled: false });
    else svc.configure({ mode: "plan" });
    assert.ok(killed.length >= 1, `${stop} should kill in-flight helper`);
    svc.emergencyStop("test cleanup");
    await Promise.race([pending, new Promise((r) => setTimeout(r, 100))]);
  }
});

test("bridge: unknown approval id rejected even with empty snapshot; no eviction replay", async () => {
  const main = require("../desktop/main.js");
  const b = main._bridge;
  const token = "probe-token-56";
  b.tokens.set(crypto.createHash("sha256").update(token).digest("hex"),
    { id: "d56", deviceName: "probe", scopes: ["approvals"], status: "approved",
      expiresAt: Date.now() + 60000 });
  const call = async (id) => {
    let status = 0;
    const req = { method: "POST", url: `/v1/approvals/${id}/decision`,
      headers: { authorization: `Bearer ${token}` }, socket: { remoteAddress: "127.0.0.1" },
      on: (ev, cb) => { if (ev === "data") cb(Buffer.from(JSON.stringify({ approved: true }))); if (ev === "end") cb(); } };
    const res = { writeHead: (s) => { status = s; }, end: () => {} };
    await main.handleBridgeRequest(req, res);
    return status;
  };
  try {
    b.snapshot.approvals = []; b.approvalDecisions.length = 0;
    assert.equal(await call("unknown-id"), 404);
    assert.equal(b.approvalDecisions.length, 0);
    b.snapshot.approvals = [{ id: "a1" }];
    assert.equal(await call("a1"), 202);
    assert.equal(await call("a1"), 409); // replay refused
  } finally {
    b.approvalDecisions.length = 0; b.snapshot.approvals = [];
    for (const [hash, rec] of b.tokens) if (rec.id === "d56") b.tokens.delete(hash);
  }
});
