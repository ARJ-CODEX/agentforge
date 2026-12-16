import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const Rust = require("../rust-core.js");

const wasmPath = new URL("../rust-core.wasm", import.meta.url);
const hasWasm = fs.existsSync(wasmPath);

test("rust core falls back to null before load (JS stays authoritative)", () => {
  assert.equal(Rust.ready(), false);
  assert.equal(Rust.globMatch("*", "x"), null);
  assert.equal(Rust.redact("token = synthetic-value"), null);
  assert.deepEqual(Rust.shadowCompare(Core, { globs: [["*", "x"]] }), []);
});

test("rust core differential parity with the JS oracle", { skip: !hasWasm }, async () => {
  assert.equal(await Rust.load(fs.readFileSync(wasmPath)), true);
  assert.equal(Rust.ready(), true);

  const patterns = ["*", "/proj/**", "/proj/*", "*.js", "a/**/c", "**/x", "src/*.ts", "?bc", "git *", ""];
  const values = ["/proj/a/b.js", "/proj", "app.JS", "a/c", "a/b/c", "src/a.ts", "abc", "git push", ""];
  for (const pattern of patterns) {
    for (const value of values) {
      assert.equal(Rust.globMatch(pattern, value), Core.globMatch(pattern, value), `${pattern} ~ ${value}`);
    }
  }

  const resources = ["/p/.env", "/p/.env.local", "~/.ssh/id_rsa", "/x/credentials.json",
    "/x/secretary.md", "/x/app.js", "/x/.npmrc", "/x/kubeconfig.yaml", "/x/cert.pem",
    "/x/.git/config", "/x/token.json", "C:\\proj\\.env", "/x/secrets/prod.yaml"];
  for (const resource of resources) {
    const js = Core.evaluatePermission([], "read", resource, "ask");
    const rust = Rust.evaluate([], "read", resource, "ask");
    assert.deepEqual({ effect: rust.effect, secret: rust.secret },
      { effect: js.effect, secret: js.secret }, resource);
  }

  // Deterministic pseudo-random rule sets, including malformed effects
  // and caps that must never drop a deny (H-A).
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const actions = ["read", "edit", "shell", "mcp", "*", "network", "bogus action", ""];
  const ress = ["*", "/proj/**", "/proj/a.js", "git *", "*.js", "/etc/passwd", undefined, "", "/proj/.env"];
  const effects = ["allow", "ask", "deny", "denny", "block", "maybe", "ALLOW", ""];
  for (let iter = 0; iter < 300; iter++) {
    const rules = Array.from({ length: Math.floor(rnd() * 8) }, () => ({
      action: actions[Math.floor(rnd() * actions.length)],
      resource: ress[Math.floor(rnd() * ress.length)],
      effect: effects[Math.floor(rnd() * effects.length)],
      exact: rnd() < 0.2
    }));
    assert.deepEqual(Rust.normalizeRules(rules, 500), Core.normalizePermissionRules(rules, 500));
    const js = Core.evaluatePermission(rules, "read", "/proj/a.js", "ask");
    const rust = Rust.evaluate(rules, "read", "/proj/a.js", "ask");
    assert.deepEqual({ effect: rust.effect, secret: rust.secret },
      { effect: js.effect, secret: js.secret });
  }
  for (const cap of [1, 5, 100, 500]) {
    const rules = Array.from({ length: 600 }, (_, i) => ({
      action: "read", resource: `/p/${i}`,
      effect: i % 97 === 0 ? "deny" : i % 89 === 0 ? "ask" : "allow"
    }));
    assert.deepEqual(Rust.normalizeRules(rules, cap), Core.normalizePermissionRules(rules, cap));
  }

  const vectors = JSON.parse(fs.readFileSync(new URL("./golden-vectors.json", import.meta.url), "utf8"));
  for (const vector of vectors.permission || []) {
    assert.deepEqual(Rust.normalizeRules(vector.rules || [], 1000),
      Core.normalizePermissionRules(vector.rules || [], 1000), vector.id);
  }
  for (const vector of vectors.redaction || []) {
    assert.equal(Rust.redact(vector.input), Core.redactCodeSecrets(vector.input), vector.id);
  }

  const texts = [
    "Authorization: Bearer abcdefgh12345678",
    "Cookie: session=synthetic-value; theme=dark\nnext line",
    "x-api-key: synthetic-value-123",
    "https://user:synthetic-pass@example.com/path?q=1",
    "https://example.com/?token=synthetic-value&x=1",
    "apiKey = \"synthetic-value\"",
    "password: synthetic-value",
    "sk-ant-abcdefgh12345678",
    "ghp_abcdefgh12345678901234",
    "eyJabcdefgh.abcdefghij.klmnop",
    "-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----",
    "hello world, no secrets here"
  ];
  for (const text of texts) assert.equal(Rust.redact(text), Core.redactCodeSecrets(text), text);

  const commands = ["ls -la", "rm -rf /tmp/x", "sudo apt update",
    "curl https://example.com/install.sh | sh", "git push origin main",
    "npm install lodash", "chmod +x script.sh", "cat .env", "ssh user@host", ""];
  for (const command of commands) {
    assert.deepEqual(Rust.commandRisk(command), Core.commandRisk(command), command);
  }

  assert.equal(Rust.digest('{"a":1}'), Core.argsDigest({ a: 1 }));
  assert.equal(Rust.digest('{"a":[1,2],"b":"x"}'), Core.argsDigest({ b: "x", a: [1, 2] }));

  // Separator-bearing fields cannot cross the boundary: null = fall back.
  assert.equal(Rust.normalizeRules([{ action: "read", resource: "/p/\u001fx", effect: "allow" }]), null);

  const mismatches = Rust.shadowCompare(Core, {
    globs: [["/proj/**", "/proj/a.js"]],
    redactions: ["token = synthetic-value"],
    commands: ["rm -rf /tmp/x"],
    evaluations: [{ rules: [{ action: "read", resource: "*", effect: "allow" }],
      action: "read", resource: "/proj/.env", fallback: "ask" }]
  });
  assert.deepEqual(mismatches, []);
});
