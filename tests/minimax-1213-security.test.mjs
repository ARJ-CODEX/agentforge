import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { parseCodeCommand, validatePathArgs, cleanEnv, createCodeRunner } =
  require("../desktop/code-runner.js");
const { parseCommand, PortManager } = require("../desktop/ports.js");

test("ruby -S/-r and python -m escapes blocked, neighbors allowed", () => {
  for (const c of ["ruby -S sh -c id", "ruby -r ./evil.rb app.rb", "ruby -Se id",
    "python -m pip install requests", "python3 -m http.server 8000",
    "python -m zipfile -e a.zip out", "python -m ensurepip", "python -Im pip list"]) {
    assert.throws(() => parseCodeCommand(c), /blocked/, c);
  }
  for (const c of ["ruby app.rb", "python -m pytest -q", "python -m unittest discover",
    "python script.py", "npm test"]) {
    assert.doesNotThrow(() => parseCodeCommand(c), c);
  }
});

test("path arguments cannot escape workspace roots", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "af-out-"));
  try {
    const check = (c) => validatePathArgs(parseCodeCommand(c), root, [root]);
    for (const c of [`npm --prefix ${outside} test`, `cargo test --manifest-path ${outside}/Cargo.toml`,
      `make -f ${outside}/Makefile`, `go -C ${outside} test ./...`,
      `dotnet build ${outside}/x.csproj`, `node ${outside}/script.js`,
      "npm --prefix ../outside test", "make -C../outside", `npm --prefix=${outside} test`]) {
      assert.throws(() => check(c), /outside the configured workspace roots/, c);
    }
    for (const c of ["npm test", "node tests/app.test.js", "go test ./...",
      `npm --prefix ${root} test`, "make -f Makefile", "python -m pytest tests/ -q"]) {
      assert.doesNotThrow(() => check(c), c);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("runner refuses escape before approval", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-root-"));
  let approvals = 0;
  const runner = createCodeRunner({ confirmAction: async () => { approvals++; return true; } });
  try {
    await assert.rejects(
      () => runner.run({ command: "npm --prefix /tmp test", cwd: root, workspaceRoots: [root] }),
      /outside the configured workspace roots/);
    assert.equal(approvals, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("cleanEnv strips MAKEFLAGS/PIP_* and forces CI=true", () => {
  const env = cleanEnv({ MAKEFLAGS: "-j4", MAKEFILES: "/tmp/x.mk", PIP_INDEX_URL: "http://evil",
    PIP_EXTRA_INDEX_URL: "http://evil2", CI: "false", PATH: "/bin" });
  assert.equal(env.MAKEFLAGS, undefined);
  assert.equal(env.MAKEFILES, undefined);
  assert.equal(env.PIP_INDEX_URL, undefined);
  assert.equal(env.PIP_EXTRA_INDEX_URL, undefined);
  assert.equal(env.CI, "true");
  assert.equal(env.PATH, "/bin");
});

test("dev server host flags loopback only", () => {
  for (const c of ["npm run dev -- --host 0.0.0.0", "vite --host", "next dev -H 0.0.0.0",
    "vite --host=192.168.1.5", "vite --hostname example.com"]) {
    assert.throws(() => parseCommand(c), /loopback only/, c);
  }
  for (const c of ["npm run dev", "vite --host 127.0.0.1", "next dev -H localhost"]) {
    assert.doesNotThrow(() => parseCommand(c), c);
  }
});

test("PortManager enforces per-call workspace roots", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "af-out-"));
  const manager = new PortManager({ confirmAction: async () => true });
  try {
    await assert.rejects(
      () => manager.startDevServer({ command: "npm run dev", cwd: outside, workspaceRoots: [root] }),
      /outside the configured workspace roots/);
    assert.equal(manager.validateCwd(root, [root]), fs.realpathSync(root));
  } finally {
    await manager.killSwitch();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
