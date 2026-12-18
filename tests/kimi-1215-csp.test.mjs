import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const main = require("../desktop/main.js");

test("meta CSP no longer carries the ignored frame-ancestors directive", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(meta, "meta CSP still present");
  assert.ok(!meta[1].includes("frame-ancestors"), "frame-ancestors removed from meta");
  // Neighboring directives are untouched.
  for (const directive of ["default-src 'self'", "script-src 'self'", "object-src 'none'",
    "base-uri 'none'", "form-action 'none'",
    "frame-src https: http://localhost:* http://127.0.0.1:*"]) {
    assert.ok(meta[1].includes(directive), `meta keeps ${directive}`);
  }
});

test("bridge HTTP responses carry the frame-ancestors header", async () => {
  const code = "KIMI1215";
  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  const port = 47851;
  await main.startBridge({
    hostMode: "localhost", port, codeHash,
    scopes: ["status"], expiresAt: Date.now() + 600000
  });
  try {
    const denied = await fetch(`http://127.0.0.1:${port}/v1/status`);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("content-security-policy"), "frame-ancestors 'none'");
    assert.equal(denied.headers.get("x-frame-options"), "DENY");
    await denied.text();
    const options = await fetch(`http://127.0.0.1:${port}/v1/status`, { method: "OPTIONS" });
    assert.equal(options.headers.get("content-security-policy"), "frame-ancestors 'none'");
    await options.text();
  } finally {
    main.stopBridge({ clearTokens: true });
  }
});

test("session header hook adds frame-ancestors only to HTTP main frames", () => {
  const added = main.applyFrameAncestorsHeader({
    url: "https://example.test/index.html", resourceType: "mainFrame",
    responseHeaders: { "Content-Type": ["text/html"] }
  });
  assert.deepEqual(added["Content-Security-Policy"], ["frame-ancestors 'none'"]);
  assert.deepEqual(added["X-Frame-Options"], ["DENY"]);

  const merged = main.applyFrameAncestorsHeader({
    url: "http://127.0.0.1:8080/", resourceType: "mainFrame",
    responseHeaders: { "content-security-policy": ["default-src 'self'"] }
  });
  assert.deepEqual(merged["content-security-policy"],
    ["default-src 'self'", "frame-ancestors 'none'"]);

  const existing = main.applyFrameAncestorsHeader({
    url: "https://example.test/", resourceType: "mainFrame",
    responseHeaders: { "Content-Security-Policy": ["frame-ancestors 'self'"],
      "X-Frame-Options": ["SAMEORIGIN"] }
  });
  assert.deepEqual(existing["Content-Security-Policy"], ["frame-ancestors 'self'"]);
  assert.deepEqual(existing["X-Frame-Options"], ["SAMEORIGIN"]);

  for (const details of [
    { url: "file:///app/index.html", resourceType: "mainFrame", responseHeaders: {} },
    { url: "https://example.test/app.js", resourceType: "script", responseHeaders: {} },
    { url: "https://example.test/frame", resourceType: "subFrame", responseHeaders: {} }
  ]) {
    assert.deepEqual(main.applyFrameAncestorsHeader(details), {},
      `untouched: ${details.resourceType} ${details.url}`);
  }
});
