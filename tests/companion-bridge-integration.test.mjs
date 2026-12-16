import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bridge = require("../desktop/main.js");
const appSource = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");

test("pairing code survives re-render without being persisted", () => {
  assert.match(appSource, /let companionPhoneCode = "";/);
  assert.match(appSource, /input\(companionPhoneCode, "text", "8-character pairing code"\)/);
  assert.match(appSource, /companionPhoneCode = pairingCode\.value\.trim\(\)\.toUpperCase\(\) \|\| companionPhoneCode/);
  assert.doesNotMatch(appSource, /companion\.pairingCode\s*=/);
});

test("companion bridge end to end: request, approve, token, status, task, approval, file, revoke", async () => {
  const code = "ABCD2345";
  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  const port = 47841;
  const base = `http://127.0.0.1:${port}`;
  await bridge.startBridge({
    hostMode: "localhost", port, codeHash,
    scopes: ["status", "tasks", "approvals", "files"],
    expiresAt: Date.now() + 600000
  });
  try {
    bridge.updateBridgeSnapshot({
      desktopName: "AgentForge Desktop", version: "1.1.0",
      agents: [{ id: "a1", name: "Agent One", role: "coder" }],
      tasks: [{ id: "t1", title: "Existing task", status: "running" }],
      approvals: [{ id: "ap1", status: "pending", tool: "shell" }]
    });

    const wrong = await fetch(`${base}/v1/pairing/requests`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceName: "Phone", code: "WRONG123", scopes: ["status"] })
    });
    assert.equal(wrong.status, 401);

    const pairing = await fetch(`${base}/v1/pairing/requests`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: "https://localhost" },
      body: JSON.stringify({ deviceName: "Phone", code, scopes: ["status", "tasks", "approvals", "files"] })
    });
    assert.equal(pairing.status, 202);
    assert.equal(pairing.headers.get("access-control-allow-origin"), "https://localhost");
    const request = await pairing.json();
    assert.ok(request.id);

    const waiting = await fetch(`${base}/v1/pairing/requests/${request.id}`, {
      headers: { "x-agentforge-pairing-code": code }
    });
    assert.equal((await waiting.json()).status, "waiting-approval");

    const noToken = await fetch(`${base}/v1/status`);
    assert.equal(noToken.status, 401);

    bridge.approvePairing(request.id, true);

    const collected = await fetch(`${base}/v1/pairing/requests/${request.id}`, {
      headers: { "x-agentforge-pairing-code": code }
    });
    const paired = await collected.json();
    assert.equal(paired.status, "paired");
    assert.ok(paired.token && paired.token.length >= 32);
    const auth = { Authorization: `Bearer ${paired.token}`, "Content-Type": "application/json" };

    // Token is issued exactly once.
    const second = await fetch(`${base}/v1/pairing/requests/${request.id}`, {
      headers: { "x-agentforge-pairing-code": code }
    });
    assert.equal((await second.json()).token, undefined);

    const status = await fetch(`${base}/v1/status`, { headers: auth });
    assert.equal(status.status, 200);
    const snapshot = await status.json();
    assert.equal(snapshot.agents[0].name, "Agent One");
    assert.equal(snapshot.approvals[0].id, "ap1");

    const task = await fetch(`${base}/v1/tasks`, {
      method: "POST", headers: auth, body: JSON.stringify({ title: "From phone" })
    });
    assert.equal(task.status, 202);

    const decision = await fetch(`${base}/v1/approvals/ap1/decision`, {
      method: "POST", headers: auth, body: JSON.stringify({ approved: true })
    });
    assert.equal(decision.status, 202);
    assert.equal((await decision.json()).status, "approved");

    const file = await fetch(`${base}/v1/attachments`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ attachment: { name: "note.txt", size: 3 } })
    });
    assert.equal(file.status, 202);

    bridge.revokePairing(request.id);
    const revoked = await fetch(`${base}/v1/status`, { headers: auth });
    assert.equal(revoked.status, 401);
  } finally {
    await bridge.stopBridge();
  }
  assert.equal(bridge.publicBridgeStatus().running, false);
});

test("declined pairing never issues a token", async () => {
  const code = "WXYZ6789";
  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  const port = 47842;
  const base = `http://127.0.0.1:${port}`;
  await bridge.startBridge({
    hostMode: "localhost", port, codeHash,
    scopes: ["status"], expiresAt: Date.now() + 600000
  });
  try {
    const pairing = await fetch(`${base}/v1/pairing/requests`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceName: "Phone", code, scopes: ["status"] })
    });
    const request = await pairing.json();
    bridge.approvePairing(request.id, false);
    const result = await fetch(`${base}/v1/pairing/requests/${request.id}`, {
      headers: { "x-agentforge-pairing-code": code }
    });
    const body = await result.json();
    assert.equal(body.status, "declined");
    assert.equal(body.token, undefined);
  } finally {
    await bridge.stopBridge();
  }
});
