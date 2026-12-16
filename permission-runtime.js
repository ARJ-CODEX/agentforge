"use strict";
/* AgentForge permission-decision runtime helpers, extracted from app.js
   so approval-requirement coverage, exact saved approvals, mode capping,
   and connection-tool decisions are runtime-testable without a DOM. */
(() => {
  const MODE_RANK = { plan: 0, ask: 1, auto: 2, full: 3 };
  function capMode(mode, cap) {
    const base = MODE_RANK[mode] !== undefined ? mode : "ask";
    if (!cap || MODE_RANK[cap] === undefined) return base;
    return MODE_RANK[base] <= MODE_RANK[cap] ? base : cap;
  }
  function approvalRequirements(decision) {
    const items = Array.isArray(decision && decision.approvals) && decision.approvals.length
      ? decision.approvals
      : [{ action: decision && (decision.ruleAction || decision.action),
           resource: decision && decision.resource }];
    const seen = new Set(); const out = [];
    for (const item of items) {
      const action = String((item && item.action) || "").slice(0, 64);
      const resource = String((item && item.resource) || "").slice(0, 1024);
      if (!action || !resource || resource === "*") return [];
      const key = `${action}\n${resource}`;
      if (!seen.has(key)) { seen.add(key); out.push({ action, resource }); }
    }
    return out;
  }
  function ledgerHas(ledger, decision) {
    /* A saved approval may be reused only when it exactly covers every
       extracted action (for example read + mcp), never just the primary
       action and never through glob matching. */
    const requirements = approvalRequirements(decision);
    if (!requirements.length || !ledger) return false;
    if (typeof ledger.hasSavedExact === "function") {
      return requirements.every(({ action, resource }) => ledger.hasSavedExact(action, resource));
    }
    if (typeof ledger.savedRules !== "function") return false;
    const saved = ledger.savedRules() || [];
    return requirements.every(({ action, resource }) =>
      saved.some((rule) => rule.effect === "allow" && rule.exact === true &&
        rule.action === action && rule.resource === resource));
  }
  function ledgerRemember(ledger, decision) {
    const requirements = approvalRequirements(decision);
    if (!requirements.length || !ledger || typeof ledger.approveAlways !== "function") return false;
    for (const { action, resource } of requirements) ledger.approveAlways(action, resource);
    return true;
  }
  function ledgerOnce(ledger, decision) {
    const requirements = approvalRequirements(decision);
    if (!ledger || typeof ledger.approveOnce !== "function") return;
    for (const { action, resource } of requirements) ledger.approveOnce(action, resource);
    if (typeof ledger.consumeOnce === "function") {
      for (const { action, resource } of requirements) ledger.consumeOnce(action, resource);
    }
  }
  function connectionDecision(input) {
    const { connectionTool, callName, mode, secretArgs, ruleSets, evaluate } = input;
    const action = `${connectionTool.service}.${connectionTool.access}`;
    const resource = `${connectionTool.service}:${callName}`;
    const base = { action: `${action} · ${callName}`, ruleAction: action, resource, mode, external: true };
    if (secretArgs) {
      return { ...base, effect: "ask", approvals: [{ action, resource }], secret: true,
        reason: "Secret-like connection arguments require explicit approval and are never auto-approved." };
    }
    for (const candidate of [action, connectionTool.access,
        connectionTool.access === "read" ? "read" : "edit", "network"]) {
      for (const candidateResource of [resource, callName, `${connectionTool.service}:*`]) {
        const evaluated = evaluate(ruleSets, candidate, candidateResource);
        if (evaluated && evaluated.rule && evaluated.effect === "deny") {
          return { ...base, effect: "deny", secret: false, reason: evaluated.reason || "Denied by permission rule." };
        }
        if (evaluated && evaluated.rule && evaluated.effect === "ask" &&
            connectionTool.access === "read" && mode !== "ask") {
          return { ...base, effect: "ask", secret: false, reason: evaluated.reason || "Approval required by permission rule." };
        }
      }
    }
    if (mode === "plan") {
      return { ...base, effect: "deny", secret: false, reason: "Plan mode is read-only; connection tools are disabled." };
    }
    if (connectionTool.access !== "read") {
      return { ...base, effect: "ask", secret: false,
        reason: `${connectionTool.service} ${connectionTool.access} actions always require approval, including in Full Access mode.` };
    }
    if (mode === "ask") {
      return { ...base, effect: "ask", secret: false, reason: "Ask mode requires approval for external connection reads." };
    }
    return { ...base, effect: "allow", secret: false,
      reason: "Read-only connection tool allowed by permission mode and connection policy." };
  }

  function effectOf(value) {
    const text = String(value && (value.effect || value.action || value.decision) || value || "").toLowerCase();
    return ["allow", "ask", "deny"].includes(text) ? text : "";
  }
  /* App-side rule normalization, extracted for runtime tests. Unlike the
     old app.js version it never slices to the first 100 rules: a deny or
     ask after many allows is retained (allows are dropped first). */
  function normalizeRules(rules, deps = {}) {
    const coreNormalize = deps.coreNormalize;
    const makeId = deps.makeId || (() => `rule-${Math.random().toString(36).slice(2, 10)}`);
    const str = deps.str || ((v, n) => String(v ?? "").slice(0, n));
    let list = Array.isArray(rules) ? rules : [];
    if (typeof coreNormalize === "function") {
      try { const fromCore = coreNormalize(list, 2000); if (Array.isArray(fromCore)) list = fromCore; } catch { /* keep raw */ }
    }
    const mapped = list.map((rule) => {
      if (!rule || typeof rule !== "object") return null;
      const effect = effectOf(rule.effect || (["allow","ask","deny"].includes(rule.action) ? rule.action : ""));
      if (!effect) return null;
      return {
        id: str(rule.id, 80) || makeId(),
        effect,
        action: str(rule.action && !["allow","ask","deny"].includes(rule.action) ? rule.action : rule.tool || rule.name || "*", 160) || "*",
        resource: str(rule.resource || rule.pattern || rule.path || "*", 1024) || "*",
        ...(rule.exact === true ? { exact: true } : {})
      };
    }).filter(Boolean);
    const LIMIT = 500;
    if (mapped.length <= LIMIT) return mapped;
    const denies = mapped.filter((r) => r.effect === "deny");
    if (denies.length >= LIMIT) return [{ id: makeId(), effect: "deny", action: "*", resource: "*" }];
    const restrictions = mapped.filter((r) => r.effect !== "allow");
    if (restrictions.length >= LIMIT) {
      return [{ id: makeId(), effect: "ask", action: "*", resource: "*" }, ...denies].slice(0, LIMIT);
    }
    const allows = mapped.filter((r) => r.effect === "allow");
    return [...allows.slice(0, LIMIT - restrictions.length), ...restrictions];
  }
  /* Map a Core decision into the app decision shape. The secret flag is
     OR-ed, never overwritten: secret-like arguments stay secret even when
     the resource itself does not look secret (H-B). */
  function mapCoreDecision(result, fallback = {}) {
    const effect = effectOf(result);
    if (!effect) return null;
    const str = fallback.str || ((v, n) => String(v ?? "").slice(0, n));
    const ruleAction = str(result.ruleAction, 64) || fallback.action || "tool";
    const resource = str(result.resource, 1024) || fallback.resource || "*";
    const approvals = Array.isArray(result.approvals) && result.approvals.length
      ? result.approvals.map((item) => ({ action: str(item && item.action, 64), resource: str(item && item.resource, 1024) }))
          .filter((item) => item.action && item.resource)
      : [{ action: ruleAction, resource }];
    return {
      effect, action: `${ruleAction} · ${fallback.callName || ""}`.trim(), ruleAction, resource, approvals,
      mode: fallback.mode || "ask",
      reason: str(result.reason, 600) || "Permission decision from configured rules.",
      secret: Boolean(result.secret || result.secretArgs || fallback.secret),
      external: Boolean(result.external)
    };
  }
  /* Companion approval registry: pending tool approvals published to the
     paired phone; a phone decision resolves exactly once. Secret
     approvals are never published (desktop-only). */
  function createCompanionApprovals(deps = {}) {
    const publish = deps.publish || (() => {});
    const makeId = deps.makeId || (() => `approval-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    const pending = new Map();
    return {
      register(decision, settle) {
        if (!decision || decision.secret || typeof settle !== "function") return null;
        const id = makeId();
        const entry = { id, title: String(decision.action || "Tool approval").slice(0, 200),
          detail: String(decision.reason || "").slice(0, 1000), status: "pending", settle };
        pending.set(id, entry);
        publish(this.list());
        return id;
      },
      resolve(id, approved) {
        const entry = pending.get(String(id || ""));
        if (!entry) return false;
        pending.delete(entry.id);
        publish(this.list());
        entry.settle(Boolean(approved), false);
        return true;
      },
      cancel(id) {
        if (!id || !pending.delete(String(id))) return false;
        publish(this.list());
        return true;
      },
      list() {
        return [...pending.values()].map(({ id, title, detail, status }) => ({ id, title, detail, status }));
      },
      has(id) { return pending.has(String(id || "")); }
    };
  }
  const api = { effectOf, normalizeRules, mapCoreDecision, createCompanionApprovals, MODE_RANK, capMode, approvalRequirements, ledgerHas, ledgerRemember, ledgerOnce, connectionDecision };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  window.AgentForgePermission = api;
})();
