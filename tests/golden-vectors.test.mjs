import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const vectors = JSON.parse(fs.readFileSync(new URL("./golden-vectors.json", import.meta.url), "utf8"));

test("golden permission vectors (behavioral, no source regex)", () => {
  for (const vector of vectors.permission) {
    const ledger = new Core.ApprovalLedger();
    for (const [action, resource] of vector.saved || []) ledger.approveAlways(action, resource);
    const result = Core.permissionDecisionForTool({
      mode: vector.mode, isMcp: Boolean(vector.isMcp), mcpServerId: vector.mcpServerId || "",
      rules: vector.rules || [], parentRules: vector.parentRules || [],
      workspaceRoots: vector.workspaceRoots || [], ledger: vector.saved ? ledger : undefined,
      call: { name: vector.call.name, argumentsText: JSON.stringify(vector.call.args || {}) }
    });
    assert.equal(result.action, vector.expect, vector.id);
    if (vector.expectSecret !== undefined) assert.equal(result.secret, vector.expectSecret, vector.id);
    if (vector.approvals) assert.deepEqual(result.approvals, vector.approvals, vector.id);
  }
});

test("golden redaction vectors", () => {
  for (const vector of vectors.redaction) {
    assert.equal(Core.redactCodeSecrets(vector.input).includes(vector.mustNotContain), false, vector.id);
  }
});

test("golden URL/SSRF vectors", () => {
  for (const vector of vectors.url) {
    assert.equal(Core.validHttpUrl(vector.input, vector.allowPrivate), vector.expect, vector.id);
  }
});

test("golden child-agent inheritance vectors", () => {
  for (const vector of vectors.child) {
    const result = Core.planChildAgent(vector.parent, vector.spec);
    if (vector.expectOk === false) { assert.equal(result.ok, false, vector.id); continue; }
    assert.equal(result.ok, true, vector.id);
    assert.equal(result.child.permissionMode, vector.expectMode, vector.id);
    assert.deepEqual(result.child.rules, vector.expectRules, vector.id);
  }
});
