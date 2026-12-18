"use strict";
let electron = {};
try { electron = require("electron"); } catch { electron = {}; }
const { app, BrowserWindow, WebContentsView, shell, session, ipcMain, clipboard, desktopCapturer, globalShortcut, screen, dialog } = typeof electron === "object" ? electron : {};
const { createControlService, redact: redactControl, isPrivateHostname, isLoopbackHostname } = require("./control");
const { PortManager } = require("./ports");
const { createCodeRunner } = require("./code-runner");
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const APP_VERSION = (() => { try { return String(require("./package.json").version || "0.0.0"); } catch { return "0.0.0"; } })();

let mainWindow = null;
let allowClose = false; // set only after the user chooses Exit (Back law)
let quitting = false;
const childProcesses = new Set();
const childExitedAt = new Map();

function pruneExitedChildren() {
  // Exited parents stay tracked briefly: their process group/tree
  // may still hold grandchildren that only a tree kill can reap.
  // Prune after a minute so helper-heavy sessions cannot leak.
  const cutoff = Date.now() - 60000;
  for (const [child, at] of childExitedAt) {
    if (at < cutoff) { childExitedAt.delete(child); childProcesses.delete(child); }
  }
}
function trackChildProcess(child) {
  if (!child || typeof child.kill !== "function") return child;
  pruneExitedChildren();
  childProcesses.add(child);
  child.once("exit", () => childExitedAt.set(child, Date.now()));
  child.once("error", () => childExitedAt.set(child, Date.now()));
  return child;
}
/* Tree kill (MiniMax desktop lesson, 2026-12-17): child.kill() only
   signals the direct child, and child.killed is set by the first
   kill() call, so gating escalation on !child.killed made SIGKILL
   dead code. Gate on exitCode/signalCode instead. Windows has no
   process groups: taskkill /T walks the tree (a Job Object with
   KILL_ON_JOB_CLOSE would need a native module and is not claimed).
   POSIX: signal the child's process group when it leads one. */
function killChildTree(child, force = false, spawnImpl) {
  if (!child || !child.pid) return;
  const exited = child.exitCode !== null && child.exitCode !== undefined ||
    child.signalCode !== null && child.signalCode !== undefined;
  try {
    if (process.platform === "win32") {
      // Exited parents get taskkill /T only inside a short grace
      // window: grandchildren may still be in the tree, but an old
      // PID may have been reused by an unrelated process tree.
      let exitedAt = childExitedAt.get(child) || 0;
      // Missing exitedAt (exit event raced tracking) must not orphan
      // grandchildren: start the grace window at first observation.
      if (exited && !exitedAt) { exitedAt = Date.now(); childExitedAt.set(child, exitedAt); }
      if (exited && Date.now() - exitedAt > 5000) return;
      const spawnFn = spawnImpl || require("node:child_process").spawn;
      const killer = spawnFn("taskkill.exe",
        ["/PID", String(child.pid), "/T", ...(force ? ["/F"] : [])],
        { shell: false, windowsHide: true, stdio: "ignore" });
      killer.once("error", () => { try { child.kill(force ? "SIGKILL" : "SIGTERM"); } catch { /* Exited. */ } });
    } else {
      // Same PID-reuse grace on POSIX: an exited leader's group id
      // may have been recycled; only signal it briefly after exit.
      let exitedAt = childExitedAt.get(child) || 0;
      if (exited && !exitedAt) { exitedAt = Date.now(); childExitedAt.set(child, exitedAt); }
      if (exited && Date.now() - exitedAt > 5000) return;
      try { process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM"); }
      catch { if (!exited) child.kill(force ? "SIGKILL" : "SIGTERM"); }
    }
  } catch { /* Process may already have exited. */ }
}
function stopChildProcesses() {
  pruneExitedChildren();
  // Snapshot: children tracked after this call must not be killed by
  // this call's escalation timer.
  const targets = [...childProcesses];
  for (const child of targets) killChildTree(child, false);
  if (!targets.length) return Promise.resolve(true);
  // No unref(): a safety escalation timer must keep the process alive
  // until it fires. The returned promise resolves only after the
  // forced tree kill, so before-quit can wait for real reaping
  // instead of abandoning SIGTERM-ignoring trees mid-escalation.
  return new Promise((resolve) => {
    setTimeout(async () => {
      for (const child of targets) killChildTree(child, true);
      /* Resolve only after reaping: wait for exit events (or PID
         disappearance) up to a bounded deadline. */
      const deadline = Date.now() + 3000;
      const alive = (child) => {
        if (child.exitCode !== null && child.exitCode !== undefined) return false;
        if (child.signalCode !== null && child.signalCode !== undefined) return false;
        if (!child.pid) return false;
        // EPERM means the process exists but is not ours to signal:
        // alive, not dead.
        try { process.kill(child.pid, 0); return true; }
        catch (error) { return Boolean(error && error.code === "EPERM"); }
      };
      while (targets.some(alive) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      if (targets.some(alive)) {
        // Deadline hit with survivors: one last forced tree kill and
        // a short final wait; resolve(false) so callers know reaping
        // was not confirmed instead of assuming a clean stop.
        for (const child of targets) killChildTree(child, true);
        const finalDeadline = Date.now() + 1000;
        while (targets.some(alive) && Date.now() < finalDeadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      const reaped = !targets.some(alive);
      for (const child of targets) {
        childProcesses.delete(child);
        childExitedAt.delete(child);
      }
      resolve(reaped);
    }, 1200);
  });
}
/* DPI/small-display clamp: at 150-200% scaling the work area in DIP
   shrinks; a fixed 900x640 minimum could exceed it and push controls
   off-screen. Clamp initial and minimum size to the work area. */
function windowSizeForWorkArea(workArea) {
  const width = Math.max(320, Number(workArea && workArea.width) || 1280);
  const height = Math.max(320, Number(workArea && workArea.height) || 800);
  return {
    width: Math.min(1280, width), height: Math.min(860, height),
    minWidth: Math.min(900, width), minHeight: Math.min(640, height)
  };
}

/* Desktop companion bridge.
   Windows/Linux desktop is the primary AgentForge app. The phone is a
   companion controller for status, agents, tasks, approvals, and sending
   files/photos to the desktop. The bridge is opt-in, local/LAN only, uses a
   short-lived pairing code plus desktop approval, issues a scoped bearer
   token, stores only token hashes in memory, rate-limits pairing attempts,
   and supports pause/revoke by deleting the token. No cloud relay is used. */
const bridge = {
  server: null, host: "127.0.0.1", port: 47831, pairing: null,
  requests: new Map(), tokens: new Map(), attempts: new Map(),
  snapshot: { desktopName: "AgentForge Desktop", version: APP_VERSION, agents: [], tasks: [], approvals: [], updatedAt: 0 },
  taskQueue: [], approvalDecisions: [], fileQueue: []
};
// Bounded queues (N4): a paired/compromised phone must not grow desktop
// memory without limit; excess work is rejected with 429, never queued.
const BRIDGE_QUEUE_CAPS = { taskQueue: 100, fileQueue: 50, approvalDecisions: 200, requests: 50 };
// Bearer tokens expire: a leaked/old phone token must not work
// forever. Seven days absolute, then the phone re-pairs.
const BRIDGE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function bridgeEvent(type, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agentforge-bridge-event", { type, payload });
}
function hashSecret(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}
function safeEqualHash(a, b) {
  const left = Buffer.from(String(a || ""), "hex");
  const right = Buffer.from(String(b || ""), "hex");
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}
const BRIDGE_ALLOWED_ORIGINS = new Set([
  "capacitor://localhost", "http://localhost", "https://localhost",
  "http://127.0.0.1", "https://127.0.0.1"
]);
/* Kimi review (1.2.15): frame-ancestors is ignored in a <meta> CSP, so
   it is delivered as a real HTTP response header instead. The desktop
   page itself loads via file:// (no headers); the companion bridge is
   the HTTP server, and the default-session hook below covers any
   HTTP(S) main-frame load of the app page. Browser-panel views use a
   separate partition and are unaffected. */
const FRAME_ANCESTORS_CSP = "frame-ancestors 'none'";
function applyFrameAncestorsHeader(details) {
  const headers = { ...((details && details.responseHeaders) || {}) };
  const url = String((details && details.url) || "");
  const isMainFrame = !details || details.resourceType === undefined || details.resourceType === "mainFrame";
  if (!isMainFrame || !/^https?:/i.test(url)) return headers;
  const key = Object.keys(headers).find((name) => name.toLowerCase() === "content-security-policy");
  if (key) {
    const values = Array.isArray(headers[key]) ? headers[key] : [headers[key]];
    if (!values.some((value) => /frame-ancestors/i.test(String(value)))) {
      headers[key] = [...values, FRAME_ANCESTORS_CSP];
    }
  } else {
    headers["Content-Security-Policy"] = [FRAME_ANCESTORS_CSP];
  }
  if (!Object.keys(headers).some((name) => name.toLowerCase() === "x-frame-options")) {
    headers["X-Frame-Options"] = ["DENY"];
  }
  return headers;
}
function sendJson(request, response, status, value) {
  const body = JSON.stringify(value);
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": FRAME_ANCESTORS_CSP,
    "X-Frame-Options": "DENY",
    "Vary": "Origin"
  };
  // Never wildcard CORS: only the companion app origins are reflected.
  // Native (non-browser) clients send no Origin and need no CORS grant.
  const origin = request && request.headers ? String(request.headers.origin || "") : "";
  if (BRIDGE_ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, X-AgentForge-Pairing-Code";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  response.writeHead(status, headers);
  response.end(body);
}
function readJson(request, limit = 2097152) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error("Request body is too large.")); request.destroy(); return; }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); }
      catch { reject(new Error("Request body must be JSON.")); }
    });
    request.on("error", reject);
  });
}
function bridgeAuth(request, scope) {
  const header = String(request.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const hash = hashSecret(token);
  const record = bridge.tokens.get(hash);
  if (!record || record.status !== "approved") return null;
  if (!record.expiresAt || record.expiresAt <= Date.now()) {
    bridge.tokens.delete(hash);
    return null;
  }
  if (scope && !record.scopes.includes(scope)) return null;
  record.lastSeenAt = Date.now();
  return record;
}
function pruneBridgeState() {
  const now = Date.now();
  for (const [hash, record] of bridge.tokens) {
    if (!record.expiresAt || record.expiresAt <= now) bridge.tokens.delete(hash);
  }
  for (const [id, record] of bridge.requests) {
    if (record.status === "pending" && record.expiresAt < now) bridge.requests.delete(id);
  }
}
function publicBridgeStatus() {
  return {
    running: Boolean(bridge.server), host: bridge.host, port: bridge.port,
    url: bridge.server ? `http://${bridge.host === "0.0.0.0" ? "DESKTOP-LAN-IP" : bridge.host}:${bridge.port}` : "",
    pairingExpiresAt: bridge.pairing ? bridge.pairing.expiresAt : 0,
    requests: [...bridge.requests.values()].map(({ codeHash, token, ...request }) => request),
    queuedTasks: bridge.taskQueue.length, queuedFiles: bridge.fileQueue.length
  };
}
async function handleBridgeRequest(request, response) {
  try {
    if (request.method === "OPTIONS") { sendJson(request, response, 204, {}); return; }
    const url = new URL(request.url || "/", "http://localhost");
    if (request.method === "POST" && url.pathname === "/v1/pairing/requests") {
      const remote = request.socket.remoteAddress || "unknown";
      const attempts = (bridge.attempts.get(remote) || []).filter((at) => Date.now() - at < 600000);
      if (attempts.length >= 8) { sendJson(request, response, 429, { error: "Too many pairing attempts. Wait 10 minutes." }); return; }
      attempts.push(Date.now()); bridge.attempts.set(remote, attempts);
      if (bridge.attempts.size > 1000) {
        for (const [key, times] of bridge.attempts) {
          if (!times.some((at) => Date.now() - at < 600000)) bridge.attempts.delete(key);
        }
      }
      const body = await readJson(request, 16384);
      if (!bridge.pairing || bridge.pairing.expiresAt < Date.now() || !safeEqualHash(hashSecret(body.code), bridge.pairing.codeHash)) {
        sendJson(request, response, 401, { error: "Pairing code is invalid or expired." }); return;
      }
      const scopes = Array.isArray(body.scopes) ? body.scopes.filter((scope) => bridge.pairing.scopes.includes(scope)) : bridge.pairing.scopes;
      const record = {
        id: crypto.randomUUID(), deviceName: String(body.deviceName || "Phone companion").slice(0, 80),
        scopes, status: "pending", createdAt: Date.now(), expiresAt: bridge.pairing.expiresAt, lastSeenAt: Date.now(),
        codeHash: bridge.pairing.codeHash, token: ""
      };
      for (const [id, existing] of bridge.requests) {
        if (existing.expiresAt < Date.now()) bridge.requests.delete(id);
      }
      if (bridge.requests.size >= BRIDGE_QUEUE_CAPS.requests) {
        sendJson(request, response, 429, { error: "Too many pending pairing requests." }); return;
      }
      bridge.requests.set(record.id, record);
      bridgeEvent("pairing-request", { id: record.id, deviceName: record.deviceName, scopes: record.scopes, status: record.status, createdAt: record.createdAt, expiresAt: record.expiresAt });
      sendJson(request, response, 202, { id: record.id, status: "waiting-approval", desktopName: bridge.snapshot.desktopName });
      return;
    }
    const pairingMatch = url.pathname.match(/^\/v1\/pairing\/requests\/([^/]+)$/);
    if (request.method === "GET" && pairingMatch) {
      const record = bridge.requests.get(pairingMatch[1]);
      const code = request.headers["x-agentforge-pairing-code"] || "";
      if (!record || !safeEqualHash(hashSecret(code), record.codeHash)) { sendJson(request, response, 404, { error: "Pairing request not found." }); return; }
      if (record.status === "approved" && record.token) {
        const token = record.token; record.token = "";
        sendJson(request, response, 200, { id: record.id, status: "paired", token, scopes: record.scopes, desktopName: bridge.snapshot.desktopName });
      } else sendJson(request, response, 200, { id: record.id, status: record.status === "pending" ? "waiting-approval" : record.status, scopes: record.scopes });
      return;
    }
    if (request.method === "GET" && url.pathname === "/v1/status") {
      if (!bridgeAuth(request, "status")) { sendJson(request, response, 401, { error: "Pairing token is missing, revoked, or lacks status scope." }); return; }
      sendJson(request, response, 200, { ...bridge.snapshot, updatedAt: Date.now(), queuedTasks: bridge.taskQueue.length, queuedFiles: bridge.fileQueue.length });
      return;
    }
    if (request.method === "POST" && url.pathname === "/v1/tasks") {
      const auth = bridgeAuth(request, "tasks");
      if (!auth) { sendJson(request, response, 401, { error: "Pairing token lacks tasks scope or was revoked." }); return; }
      const body = await readJson(request, 65536);
      const title = String(body.title || "").trim().slice(0, 240);
      if (!title) { sendJson(request, response, 400, { error: "Task title is required." }); return; }
      if (bridge.taskQueue.length >= BRIDGE_QUEUE_CAPS.taskQueue) {
        sendJson(request, response, 429, { error: "Desktop task queue is full." }); return;
      }
      const task = { id: crypto.randomUUID(), title, detail: String(body.detail || "").slice(0, 4000), source: auth.deviceName, createdAt: Date.now() };
      bridge.taskQueue.push(task); bridgeEvent("companion-task", task);
      sendJson(request, response, 202, { id: task.id, status: "queued-on-desktop" });
      return;
    }
    const approvalMatch = url.pathname.match(/^\/v1\/approvals\/([^/]+)\/decision$/);
    if (request.method === "POST" && approvalMatch) {
      const auth = bridgeAuth(request, "approvals");
      if (!auth) { sendJson(request, response, 401, { error: "Pairing token lacks approvals scope or was revoked." }); return; }
      const body = await readJson(request, 16384);
      const approvalId = decodeURIComponent(approvalMatch[1]).slice(0, 128);
      // Replay guard: the first decision for an approval id wins;
      // a second (replayed or flipped) decision is refused. When the
      // desktop has published pending approvals, unknown ids 404.
      const known = Array.isArray(bridge.snapshot.approvals) ? bridge.snapshot.approvals : [];
      // Fail-closed even when no approvals are published: an empty
      // snapshot means nothing is pending, not "accept any id"
      // (a phone could otherwise pre-decide a future approval).
      if (!known.some((item) => item && String(item.id) === approvalId)) {
        sendJson(request, response, 404, { error: "Approval not found or already decided." }); return;
      }
      if (bridge.approvalDecisions.some((item) => item.id === approvalId)) {
        sendJson(request, response, 409, { error: "Approval already decided; replay refused." }); return;
      }
      const decision = {
        id: approvalId, approved: body.approved === true, source: auth.deviceName,
        createdAt: Date.now(), nonce: crypto.randomUUID()
      };
      if (bridge.approvalDecisions.length >= BRIDGE_QUEUE_CAPS.approvalDecisions) {
        // Never evict decided ids to make room: eviction would let
        // an old approval id be decided (replayed/flipped) again.
        sendJson(request, response, 429, { error: "Approval decision log is full." }); return;
      }
      bridge.approvalDecisions.push(decision);
      bridgeEvent("companion-approval", decision);
      sendJson(request, response, 202, { id: decision.id, status: decision.approved ? "approved" : "declined" });
      return;
    }
    if (request.method === "POST" && url.pathname === "/v1/attachments") {
      const auth = bridgeAuth(request, "files");
      if (!auth) { sendJson(request, response, 401, { error: "Pairing token lacks files scope or was revoked." }); return; }
      const body = await readJson(request, 2097152);
      const attachment = body.attachment && typeof body.attachment === "object" ? body.attachment : null;
      if (!attachment || !attachment.name) { sendJson(request, response, 400, { error: "Attachment metadata is required." }); return; }
      if (bridge.fileQueue.length >= BRIDGE_QUEUE_CAPS.fileQueue) {
        sendJson(request, response, 429, { error: "Desktop file queue is full." }); return;
      }
      const queued = { id: crypto.randomUUID(), attachment, source: auth.deviceName, createdAt: Date.now() };
      bridge.fileQueue.push(queued); bridgeEvent("companion-file", queued);
      sendJson(request, response, 202, { id: queued.id, status: "queued-on-desktop" });
      return;
    }
    sendJson(request, response, 404, { error: "Unknown AgentForge bridge endpoint." });
  } catch (error) {
    sendJson(request, response, 400, { error: String(error.message || "Bridge request failed.").slice(0, 300) });
  }
}
function stopBridge(options = {}) {
  return new Promise((resolve) => {
    bridge.pairing = null;
    if (options.clearTokens) {
      // Explicit stop / kill switch revokes every bearer token, so a
      // later restart cannot silently revive old pairings. The
      // internal restart inside startBridge keeps them.
      bridge.tokens.clear();
      bridge.requests.clear();
    }
    if (!bridge.server) { resolve(publicBridgeStatus()); return; }
    const server = bridge.server; bridge.server = null;
    if (typeof server.closeAllConnections === "function") {
      try { server.closeAllConnections(); } catch { /* Gone. */ }
    }
    server.close(() => resolve(publicBridgeStatus()));
    setTimeout(() => resolve(publicBridgeStatus()), 1000).unref();
  });
}
async function startBridge(options = {}, deps = {}) {
  if (options.hostMode === "lan") {
    // LAN exposure needs native main-process approval, never a renderer flag.
    const confirm = deps.confirmAction;
    const approved = typeof confirm === "function" && await confirm({
      scope: "bridge", action: "start LAN companion bridge",
      args: { hostMode: "lan", port: options.port || 47831, scopes: options.scopes || [] },
      reason: "The companion bridge will listen on your private LAN (0.0.0.0). Pairing still needs a short-lived code and desktop approval."
    }).catch(() => false);
    if (!approved) throw new Error("LAN companion bridge denied in native approval dialog.");
  }
  return stopBridge().then(() => new Promise((resolve, reject) => {
    bridge.host = options.hostMode === "lan" ? "0.0.0.0" : "127.0.0.1";
    bridge.port = Math.min(65535, Math.max(1024, Number(options.port) || 47831));
    bridge.pairing = {
      codeHash: String(options.codeHash || ""), scopes: Array.isArray(options.scopes) ? options.scopes.slice(0, 10) : [],
      expiresAt: Math.min(Date.now() + 600000, Number(options.expiresAt) || Date.now() + 600000)
    };
    if (!/^[a-f0-9]{64}$/.test(bridge.pairing.codeHash)) { reject(new Error("Pairing code hash is invalid.")); return; }
    pruneBridgeState();
    bridge.server = http.createServer((request, response) => {
      handleBridgeRequest(request, response).catch(() => {
        try { if (!response.headersSent) sendJson(request, response, 400, { error: "Bridge request failed." }); }
        catch { response.destroy(); }
      });
    });
    bridge.server.headersTimeout = 10000;
    bridge.server.requestTimeout = 60000;
    bridge.server.keepAliveTimeout = 5000;
    bridge.server.maxConnections = 50;
    bridge.server.on("clientError", (_error, socket) => { try { socket.destroy(); } catch { /* Gone. */ } });
    bridge.server.once("error", reject);
    bridge.server.listen(bridge.port, bridge.host, () => resolve(publicBridgeStatus()));
  }));
}
function approvePairing(requestId, approved) {
  const record = bridge.requests.get(String(requestId || ""));
  if (!record) return publicBridgeStatus();
  if (!approved) {
    if (record.status === "pending") record.status = "declined";
    return publicBridgeStatus();
  }
  // Replay guard: only a pending, unexpired request can be approved,
  // exactly once. Re-approving must not mint a second live token.
  if (record.status !== "pending" || record.expiresAt < Date.now()) {
    if (record.status === "pending") record.status = "expired";
    return publicBridgeStatus();
  }
  for (const [hash, existing] of bridge.tokens) {
    if (existing.id === record.id) bridge.tokens.delete(hash);
  }
  const token = crypto.randomBytes(32).toString("base64url");
  record.status = "approved"; record.token = token; record.lastSeenAt = Date.now();
  bridge.tokens.set(hashSecret(token), {
    id: record.id, deviceName: record.deviceName, scopes: record.scopes,
    status: "approved", lastSeenAt: Date.now(),
    expiresAt: Date.now() + BRIDGE_TOKEN_TTL_MS
  });
  bridge.pairing = null;
  return publicBridgeStatus();
}
function revokePairing(requestId) {
  const record = bridge.requests.get(String(requestId || ""));
  if (record) record.status = "revoked";
  for (const [hash, token] of bridge.tokens) if (token.id === String(requestId || "")) bridge.tokens.delete(hash);
  return publicBridgeStatus();
}
function updateBridgeSnapshot(snapshot) {
  if (snapshot && typeof snapshot === "object") {
    bridge.snapshot = {
      desktopName: String(snapshot.desktopName || "AgentForge Desktop").slice(0, 80),
      version: String(snapshot.version || APP_VERSION).slice(0, 40),
      agents: Array.isArray(snapshot.agents) ? snapshot.agents.slice(0, 100) : [],
      tasks: Array.isArray(snapshot.tasks) ? snapshot.tasks.slice(0, 100) : [],
      approvals: Array.isArray(snapshot.approvals) ? snapshot.approvals.slice(0, 100) : [],
      updatedAt: Date.now()
    };
  }
  return publicBridgeStatus();
}
function registerBridgeIpc() {
  const guard = (handler) => (event, ...args) => { assertRenderer(event); return handler(...args); };
  ipcMain.handle("agentforge-confirm-exit", guard(() => {
    allowClose = true;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    return true;
  }));
  ipcMain.handle("agentforge-bridge-start", guard((options) => startBridge(options || {}, { confirmAction: nativeConfirmAction })));
  ipcMain.handle("agentforge-bridge-stop", guard(() => stopBridge({ clearTokens: true })));
  ipcMain.handle("agentforge-bridge-status", guard(() => publicBridgeStatus()));
  ipcMain.handle("agentforge-bridge-snapshot", guard((snapshot) => updateBridgeSnapshot(snapshot)));
  ipcMain.handle("agentforge-bridge-approve-pairing", guard((requestId, approved) => approvePairing(requestId, approved)));
  ipcMain.handle("agentforge-bridge-revoke", guard((requestId) => revokePairing(requestId)));
}

/* Secure internal browser: isolated WebContentsViews in a dedicated
   persistent partition. Pages get no preload, no Node, no device
   permissions, and downloads are blocked. Only the AgentForge renderer
   may drive tabs through validated IPC. */
const browserViews = new Map();
let browserSessionReady = false;
function normalizeBrowserUrl(value) {
  try {
    const url = new URL(String(value || "").slice(0, 4096));
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    // SSRF guard: LAN/link-local/cloud-metadata hosts are refused in
    // the internal browser and for openExternal. Loopback remains
    // for local dev servers. (DNS rebinding by a public name is not
    // resolvable synchronously; cross-origin sensitive navigation
    // is still blocked by isSensitiveBrowserUrl below.)
    if (isPrivateHostname(url.hostname)) return "";
    if (url.protocol === "http:" && !isLoopbackHostname(url.hostname)) url.protocol = "https:";
    return url.toString();
  } catch { return ""; }
}
function browserEvent(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agentforge-browser-event", payload);
}
function browserState(tabId, view, extra = {}) {
  const wc = view.webContents;
  return { tabId, url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(),
    canGoBack: wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack(),
    canGoForward: wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward(), ...extra };
}
function ensureBrowserSession() {
  if (browserSessionReady || !session) return;
  const ses = session.fromPartition("persist:agentforge-browser");
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (event, item) => {
    event.preventDefault();
    browserEvent({ type: "download-blocked", url: item.getURL() });
  });
  browserSessionReady = true;
}
function isSensitiveBrowserUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const privateHost = isLoopbackHostname(host) || isPrivateHostname(host);
    return privateHost || /(^|[./_-])(login|sign-?in|auth|oauth|account|wallet|checkout|payment|pay|bank|password|admin)([./_-]|$)/i.test(host + url.pathname);
  } catch { return true; }
}
function getBrowserView(tabId) {
  const id = String(tabId || "").slice(0, 80);
  if (!id || !mainWindow || mainWindow.isDestroyed()) throw new Error("Browser tab is unavailable.");
  let view = browserViews.get(id);
  if (view) return view;
  if (browserViews.size >= 12) throw new Error("Browser tab limit reached.");
  ensureBrowserSession();
  view = new WebContentsView({ webPreferences: {
    partition: "persist:agentforge-browser", contextIsolation: true,
    nodeIntegration: false, sandbox: true, webSecurity: true,
    allowRunningInsecureContent: false, spellcheck: true
  }});
  view.setVisible(false);
  mainWindow.contentView.addChildView(view);
  browserViews.set(id, view);
  const wc = view.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    const safe = normalizeBrowserUrl(url);
    if (safe) browserEvent({ type: "popup", url: safe });
    return { action: "deny" };
  });
  wc.on("will-navigate", (event, url) => {
    const safe = normalizeBrowserUrl(url);
    if (!safe) { event.preventDefault(); return; }
    let currentOrigin = "";
    try { currentOrigin = new URL(wc.getURL()).origin; } catch { /* First navigation. */ }
    let nextOrigin = "";
    try { nextOrigin = new URL(safe).origin; } catch { /* Invalid handled above. */ }
    if (currentOrigin && nextOrigin !== currentOrigin && isSensitiveBrowserUrl(safe)) {
      event.preventDefault();
      browserEvent({ type: "popup", url: safe });
    }
  });
  wc.on("will-redirect", (event, url) => {
    const safe = normalizeBrowserUrl(url);
    if (!safe) { event.preventDefault(); return; }
    let current = null;
    try { current = new URL(wc.getURL()); } catch { /* First navigation. */ }
    const next = new URL(safe);
    if (current && (next.origin !== current.origin && isSensitiveBrowserUrl(safe) ||
        (current.protocol === "https:" && next.protocol === "http:"))) {
      event.preventDefault();
      browserEvent({ type: "popup", url: safe });
    }
  });
  wc.on("will-attach-webview", (event) => event.preventDefault());
  for (const name of ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"]) {
    wc.on(name, () => browserEvent(browserState(id, view, { type: "state" })));
  }
  wc.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) browserEvent(browserState(id, view, { type: "error", error: description || String(code), url }));
  });
  wc.on("render-process-gone", (_event, details) => browserEvent(browserState(id, view, { type: "error", error: details.reason || "renderer exited" })));
  return view;
}
function destroyBrowserView(tabId) {
  const id = String(tabId || "");
  const view = browserViews.get(id); if (!view) return;
  browserViews.delete(id);
  try { mainWindow?.contentView.removeChildView(view); } catch { /* Window may be closing. */ }
  try { view.webContents.close({ waitForBeforeUnload: false }); } catch { /* Already closed. */ }
}
function destroyAllBrowserViews() { for (const id of [...browserViews.keys()]) destroyBrowserView(id); }
let controlService = null;
let controlIndicatorWindow = null;
function updateControlIndicator(status) {
  if (!status || !status.enabled) {
    if (controlIndicatorWindow && !controlIndicatorWindow.isDestroyed()) controlIndicatorWindow.close();
    controlIndicatorWindow = null;
    return;
  }
  if (!controlIndicatorWindow || controlIndicatorWindow.isDestroyed()) {
    const display = screen ? screen.getPrimaryDisplay() : { workArea: { x: 0, y: 0, width: 1280, height: 800 } };
    controlIndicatorWindow = new BrowserWindow({
      width: 330, height: 64, x: display.workArea.x + display.workArea.width - 346,
      y: display.workArea.y + display.workArea.height - 80,
      frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
      focusable: false, resizable: false, show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    controlIndicatorWindow.setIgnoreMouseEvents(false);
    controlIndicatorWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      "<body style='margin:0;font:600 14px system-ui;background:#160b0d;color:#ffd9a8;border:1px solid #d7263d;border-radius:999px;padding:12px 16px'>● AgentForge control enabled — Ctrl+Alt+Shift+Escape stops</body>"));
    controlIndicatorWindow.once("ready-to-show", () => controlIndicatorWindow && controlIndicatorWindow.showInactive());
    controlIndicatorWindow.on("closed", () => { controlIndicatorWindow = null; });
  }
}
let confirmChain = Promise.resolve();
function nativeConfirmAction(request) {
  // Serialize dialogs: overlapping approvals cannot be confused or
  // harvested by a burst of requests, and each dialog is its own
  // one-time decision (nonce + 2-minute expiry, checked on answer).
  const run = confirmChain.then(() => nativeConfirmActionOnce(request));
  confirmChain = run.catch(() => {});
  return run;
}
async function nativeConfirmActionOnce({ scope, action, args, reason }) {
  if (!dialog || !mainWindow || mainWindow.isDestroyed()) return false;
  const nonce = crypto.randomUUID();
  const issuedAt = Date.now();
  const scrub = (value, key = "", depth = 0) => {
    if (depth > 6) return "[nested]";
    if (/(api[_-]?key|access[_-]?token|refresh[_-]?token|auth|authorization|cookie|credential|password|passwd|pwd|private[_-]?key|secret|session|token)/i.test(key)) return "[redacted-secret]";
    if (Array.isArray(value)) return value.slice(0, 30).map((item) => scrub(item, key, depth + 1));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 50).map(([k, v]) => [k, scrub(v, k, depth + 1)]));
    return typeof value === "string" ? redactControl(value) : value;
  };
  const result = await dialog.showMessageBox(mainWindow, {
    type: "warning", buttons: ["Deny", "Approve once"], defaultId: 0, cancelId: 0, noLink: true,
    title: `Approve AgentForge ${scope} action`,
    message: `${scope} · ${action}`,
    detail: `${reason || "This action needs your approval."}\n\n${JSON.stringify(scrub(args || {}), null, 2).slice(0, 1200)}\n\nApproval ${nonce.slice(0, 8)} expires in 2 minutes and works once.`
  });
  if (Date.now() - issuedAt > 120000) return false;
  return result.response === 1;
}
function getControlService() {
  if (controlService) return controlService;
  controlService = createControlService({
    clipboard, desktopCapturer, globalShortcut, shell, trackChild: trackChildProcess,
    emit: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agentforge-control-event", payload);
    },
    onIndicator: updateControlIndicator,
    confirmAction: nativeConfirmAction,
    getBrowserView,
    destroyBrowserView,
    listBrowserTabs: () => [...browserViews.entries()].map(([tabId, view]) => browserState(tabId, view)),
    openBrowserTab: async (tabId, url) => {
      const view = getBrowserView(tabId);
      await view.webContents.loadURL(url);
      browserEvent({ type: "agent-open", tabId, url });
      return browserState(tabId, view);
    },
    focusMainWindow: () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error("AgentForge window is unavailable.");
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show(); mainWindow.focus();
    }
  });
  return controlService;
}
function registerControlIpc() {
  ipcMain.handle("agentforge-control-configure", (event, options) => { assertRenderer(event); return getControlService().configure(options || {}); });
  ipcMain.handle("agentforge-control-execute", async (event, request) => {
    assertRenderer(event);
    try { return await getControlService().execute(request || {}); }
    catch (error) {
      if (error && error.code) throw new Error(`[${error.code}] ${error.message}`);
      throw error;
    }
  });
  ipcMain.handle("agentforge-control-emergency-stop", (event) => { assertRenderer(event); return getControlService().emergencyStop("renderer"); });
  ipcMain.handle("agentforge-control-status", (event) => { assertRenderer(event); return getControlService().status(); });
  ipcMain.handle("agentforge-control-audit", (event) => { assertRenderer(event); return getControlService().audit(); });
}
function assertRenderer(event) {
  if (!mainWindow || mainWindow.isDestroyed() || !event || event.sender !== mainWindow.webContents) {
    throw new Error("Untrusted IPC sender.");
  }
  const frame = event.senderFrame;
  if (frame && mainWindow.webContents.mainFrame && frame !== mainWindow.webContents.mainFrame) {
    throw new Error("Untrusted IPC frame.");
  }
  const frameUrl = frame && typeof frame.url === "string" ? frame.url : "";
  if (frameUrl && !isAllowedNavigation(frameUrl)) throw new Error("Untrusted IPC frame URL.");
}
let portManager = null;
function getPortManager() {
  if (!portManager) {
    portManager = new PortManager({
      confirmAction: nativeConfirmAction,
      onEvent: (payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("agentforge-ports-event", payload);
      }
    });
  }
  return portManager;
}
function registerPortsIpc() {
  const guard = (handler) => (event, ...args) => { assertRenderer(event); return handler(...args); };
  ipcMain.handle("agentforge-ports-list", guard(() => getPortManager().listListeningPorts()));
  ipcMain.handle("agentforge-ports-health", guard((options) => getPortManager().healthCheck(options || {})));
  ipcMain.handle("agentforge-ports-start-dev", guard((options) => getPortManager().startDevServer(options || {})));
  ipcMain.handle("agentforge-ports-stop-dev", guard((id) => getPortManager().stopDevServer(id)));
  ipcMain.handle("agentforge-ports-start-forward", guard((options) => getPortManager().startForward(options || {})));
  ipcMain.handle("agentforge-ports-start-ssh", guard((options) => getPortManager().startSshTunnel(options || {})));
  ipcMain.handle("agentforge-ports-stop-forward", guard((id) => getPortManager().stopForward(id)));
  ipcMain.handle("agentforge-ports-kill-switch", guard(async () => {
    // Kill switch means no managed exposure remains: ports gateway,
    // companion bridge on 0.0.0.0 (tokens revoked), and code runs.
    if (codeRunner) codeRunner.cancelAll();
    await stopBridge({ clearTokens: true });
    return getPortManager().killSwitch();
  }));
  ipcMain.handle("agentforge-ports-status", guard(() => getPortManager().status()));
}
let codeRunner = null;
function getCodeRunner() {
  if (!codeRunner) {
    codeRunner = createCodeRunner({
      confirmAction: nativeConfirmAction,
      trackChild: trackChildProcess,
      killTree: (child, force) => killChildTree(child, force)
    });
  }
  return codeRunner;
}
function registerCodeIpc() {
  ipcMain.handle("agentforge-code-run", async (event, options) => {
    assertRenderer(event);
    const opts = options && typeof options === "object" ? options : {};
    return getCodeRunner().run({
      command: opts.command, cwd: opts.cwd, workspaceRoots: opts.workspaceRoots,
      timeoutMs: opts.timeoutMs,
      runId: typeof opts.runId === "string" ? opts.runId.slice(0, 80) : undefined
    });
  });
  ipcMain.handle("agentforge-code-cancel", (event, runId) => {
    assertRenderer(event);
    return getCodeRunner().cancel(String(runId || "").slice(0, 80));
  });
}
function registerBrowserIpc() {
  ipcMain.handle("agentforge-browser-navigate", async (event, tabId, rawUrl) => {
    assertRenderer(event);
    const url = normalizeBrowserUrl(rawUrl); if (!url) throw new Error("Only http and https pages can open.");
    const view = getBrowserView(tabId);
    await view.webContents.loadURL(url);
    return browserState(String(tabId), view);
  });
  ipcMain.handle("agentforge-browser-bounds", (event, tabId, bounds) => {
    assertRenderer(event);
    for (const [id, view] of browserViews) {
      const active = id === String(tabId) && bounds && bounds.visible;
      view.setVisible(Boolean(active));
      if (active) view.setBounds({
        x: Math.max(0, Math.round(Number(bounds.x) || 0)), y: Math.max(0, Math.round(Number(bounds.y) || 0)),
        width: Math.max(0, Math.round(Number(bounds.width) || 0)), height: Math.max(0, Math.round(Number(bounds.height) || 0))
      });
    }
    return true;
  });
  ipcMain.handle("agentforge-browser-action", (event, tabId, action) => {
    assertRenderer(event);
    const view = getBrowserView(tabId), wc = view.webContents;
    if (action === "back") wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack();
    else if (action === "forward") wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward();
    else if (action === "reload") wc.reload();
    else if (action === "stop") wc.stop();
    else throw new Error("Unknown browser action.");
    return browserState(String(tabId), view);
  });
  ipcMain.handle("agentforge-browser-zoom", (event, tabId, factor) => {
    assertRenderer(event);
    const view = getBrowserView(tabId);
    const zoom = Math.min(2, Math.max(0.5, Number(factor) || 1));
    view.webContents.setZoomFactor(zoom); return zoom;
  });
  ipcMain.handle("agentforge-browser-capture", async (event, tabId) => {
    assertRenderer(event);
    const view = getBrowserView(tabId), wc = view.webContents;
    const image = await wc.capturePage();
    const size = image.getSize();
    if (!size.width || !size.height || size.width * size.height > 60000000) throw new Error("Browser capture dimensions exceed the safety limit.");
    return { dataUrl: `data:image/png;base64,${image.toPNG().toString("base64")}`,
      url: wc.getURL(), title: wc.getTitle(),
      viewport: { width: size.width, height: size.height, devicePixelRatio: 1, zoom: wc.getZoomFactor() } };
  });
  ipcMain.handle("agentforge-browser-close-tab", (event, tabId) => { assertRenderer(event); destroyBrowserView(tabId); return true; });
  ipcMain.handle("agentforge-browser-open-external", async (event, rawUrl) => {
    assertRenderer(event);
    const url = normalizeBrowserUrl(rawUrl); if (!url) throw new Error("Only http and https pages can open externally.");
    await shell.openExternal(url); return true;
  });
  ipcMain.handle("agentforge-browser-clear-data", async (event) => {
    assertRenderer(event); ensureBrowserSession();
    const ses = session.fromPartition("persist:agentforge-browser");
    await ses.clearStorageData(); await ses.clearCache(); return true;
  });
}

function appRoot() {
  const candidates = [__dirname, path.join(__dirname, ".."), process.resourcesPath || ""];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return __dirname;
}
function isAllowedNavigation(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") return false;
    const indexUrl = pathToFileURL(path.join(appRoot(), "index.html")).toString();
    return url === indexUrl || url.startsWith(`${indexUrl}#`);
  } catch { return false; }
}
function createWindow() {
  const workArea = screen ? screen.getPrimaryDisplay().workAreaSize : null;
  mainWindow = new BrowserWindow({
    ...windowSizeForWorkArea(workArea),
    show: false,
    backgroundColor: "#0b0b0f",
    autoHideMenuBar: true,
    icon: path.join(appRoot(), "icon-512.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true
    }
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    if (details && details.reason === "clean-exit") return;
    try { if (codeRunner) codeRunner.cancelAll(); } catch { /* best effort */ }
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const safe = normalizeBrowserUrl(url);
    if (safe && /^https:/i.test(safe)) shell.openExternal(safe);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  /* Back law (2026-12-17): closing the desktop window asks Stay/Exit
     in the page first; only the confirmed Exit IPC sets allowClose. */
  mainWindow.on("close", (event) => {
    if (allowClose || quitting) return;
    event.preventDefault();
    mainWindow.webContents.executeJavaScript(
      "window.__arjRequestExit ? window.__arjRequestExit() : null").catch(() => {});
  });
  mainWindow.on("closed", () => { destroyAllBrowserViews(); mainWindow = null; });
  mainWindow.loadFile(path.join(appRoot(), "index.html"));
  if (process.env.AGENTFORGE_SMOKE_TEST === "1") {
    mainWindow.webContents.once("did-finish-load", async () => {
      const smokeZoom = Number(process.env.AGENTFORGE_SMOKE_ZOOM);
      if (smokeZoom >= 0.5 && smokeZoom <= 3) {
        mainWindow.webContents.setZoomFactor(smokeZoom);
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
      try {
        const result = await mainWindow.webContents.executeJavaScript("({ title: document.title, skills: document.body.textContent.includes('Skills'), intensity: document.body.textContent.includes('Work intensity'), overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, browser: Boolean(window.AgentForgeBrowser && window.agentForgeDesktop?.browser) })");
        if (process.env.AGENTFORGE_BROWSER_SMOKE_URL) {
          await mainWindow.webContents.executeJavaScript(`window.AgentForgeBrowser.open(${JSON.stringify(process.env.AGENTFORGE_BROWSER_SMOKE_URL)})`);
          await new Promise((resolve) => setTimeout(resolve, 5000));
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(path.join(appRoot(), "docs", "screenshot-browser-electron.png"), image.toPNG());
          result.browserViews = browserViews.size;
          result.browserUrl = [...browserViews.values()][0]?.webContents.getURL() || "";
          await mainWindow.webContents.executeJavaScript("window.AgentForgeBrowser.close()");
          await new Promise((resolve) => setTimeout(resolve, 500));
          result.browserViewsAfterClose = browserViews.size;
        }
        console.log(`AGENTFORGE_SMOKE ${JSON.stringify(result)}`);
        app.exit(result.skills && result.intensity && !result.overflow ? 0 : 2);
      } catch (error) {
        console.error(`AGENTFORGE_SMOKE_ERROR ${error.message}`);
        app.exit(3);
      }
    });
    setTimeout(() => { console.error("AGENTFORGE_SMOKE_TIMEOUT"); app.exit(4); }, 30000).unref();
  }
}
const singleInstance = app ? app.requestSingleInstanceLock() : false;
if (app && !singleInstance) {
  app.quit();
} else if (app) {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: applyFrameAncestorsHeader(details) });
    });
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    registerBridgeIpc();
    registerBrowserIpc();
    registerControlIpc();
    registerPortsIpc();
    registerCodeIpc();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}
let quitCleanupDone = false;
let quitCleanupStarted = false;
if (app) app.on("before-quit", (event) => {
  quitting = true;
  if (quitCleanupDone) return;
  // Always wait (bounded) for cleanup: previously an empty tracked-
  // child set let the app quit immediately, abandoning killSwitch
  // before its SIGKILL escalation could reap a stubborn dev-server
  // tree, and the fixed 2s wait was shorter than that escalation.
  event.preventDefault();
  if (quitCleanupStarted) return;
  quitCleanupStarted = true;
  if (controlService) controlService.dispose();
  updateControlIndicator(null);
  destroyAllBrowserViews();
  if (codeRunner) codeRunner.cancelAll();
  stopBridge({ clearTokens: true });
  const jobs = [stopChildProcesses()];
  if (portManager) jobs.push(portManager.killSwitch().catch(() => {}));
  let hardTimer = null;
  Promise.race([
    Promise.allSettled(jobs),
    new Promise((resolve) => { hardTimer = setTimeout(resolve, 7000); })
  ]).then(() => {
    clearTimeout(hardTimer);
    quitCleanupDone = true;
    app.quit();
  });
});
if (app) app.on("window-all-closed", () => {
  stopChildProcesses();
  if (process.platform !== "darwin" || quitting) app.quit();
});
if (app) {
  let fatalCleanupStarted = false;
  const fatalCleanup = (label, error) => {
    if (fatalCleanupStarted) return;
    fatalCleanupStarted = true;
    try { console.error(`AgentForge fatal ${label}:`, error && error.message ? error.message : error); } catch { /* Logging must not block cleanup. */ }
    // A main-process crash must not orphan detached dev servers,
    // gateways, tunnels, or code-runner trees.
    try { if (codeRunner) codeRunner.cancelAll(); } catch { /* Continue cleanup. */ }
    try { stopBridge({ clearTokens: true }); } catch { /* Continue cleanup. */ }
    const jobs = [stopChildProcesses()];
    if (portManager) jobs.push(portManager.killSwitch().catch(() => {}));
    let hardTimer = null;
    Promise.race([
      Promise.allSettled(jobs),
      new Promise((resolve) => { hardTimer = setTimeout(resolve, 7000); })
    ]).then(() => {
      clearTimeout(hardTimer);
      try { app.exit(1); } catch { process.exit(1); }
    });
  };
  process.on("uncaughtException", (error) => fatalCleanup("uncaughtException", error));
  process.on("unhandledRejection", (error) => fatalCleanup("unhandledRejection", error));
}
let signalCleanupStarted = false;
async function handleSignal() {
  if (signalCleanupStarted) return;
  signalCleanupStarted = true;
  try {
    if (codeRunner) codeRunner.cancelAll();
    try { stopBridge({ clearTokens: true }); } catch { /* Continue cleanup. */ }
    const jobs = [stopChildProcesses()];
    if (portManager) jobs.push(portManager.killSwitch().catch(() => {}));
    let hardTimer = null;
    await Promise.race([
      Promise.allSettled(jobs),
      new Promise((resolve) => { hardTimer = setTimeout(resolve, 7000); })
    ]);
    clearTimeout(hardTimer);
  } finally {
    if (app) app.quit(); else process.exit(0);
  }
}
process.on("SIGTERM", handleSignal);
process.on("SIGINT", handleSignal);
module.exports = { killChildTree, windowSizeForWorkArea, assertRenderer, normalizeBrowserUrl, isAllowedNavigation, trackChildProcess, stopChildProcesses, startBridge, stopBridge, publicBridgeStatus, handleBridgeRequest, approvePairing, revokePairing, updateBridgeSnapshot, getControlService, getPortManager, getCodeRunner, BRIDGE_TOKEN_TTL_MS, FRAME_ANCESTORS_CSP, applyFrameAncestorsHeader, _bridge: bridge };
