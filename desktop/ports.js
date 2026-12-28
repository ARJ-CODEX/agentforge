"use strict";
/* AgentForge system ports (desktop only).
   Security defaults are intentionally strict:
   - discovery and health checks are local/read-only;
   - dev servers and SSH tunnels require explicit approval;
   - forwarding binds to 127.0.0.1 by default;
   - LAN/public exposure is an authenticated HTTP gateway with a random
     token, short expiry, rate limits, audit events, and revoke/stop;
   - raw unauthenticated LAN/public TCP exposure is refused;
   - every child process, socket, server, and timer is tracked for the
     kill switch and application quit. */
const net = require("node:net");
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");
const os = require("node:os");
const { cleanEnv, inlineCodeViolation, hasWindowsAlias, isInsideRoot, validatePathArgs, SECRET_TOKEN_RE } = require("./code-runner");

const MAX_AUDIT = 300;
const MAX_LOG_LINES = 500;
const MAX_LOG_CHARS = 65536;
const MAX_SERVERS = 12;
const MAX_FORWARDS = 12;
// npx is deliberately absent: it downloads and runs remote code.
const DEV_EXECUTABLES = new Set([
  "node", "npm", "pnpm", "yarn", "bun", "deno", "python", "python3", "py",
  "php", "ruby", "go", "cargo", "dotnet", "java", "mvn", "gradle", "rails",
  "flask", "uvicorn", "gunicorn", "http-server", "vite", "next", "astro", "ng"
]);
const MAX_GATEWAY_REQUEST_BYTES = 10 * 1024 * 1024;
const MAX_GATEWAY_RESPONSE_BYTES = 100 * 1024 * 1024;

function cleanText(value, max = 300) {
  return String(value == null ? "" : value).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}
function validPort(value, { allowZero = false } = {}) {
  const port = Number(value);
  return Number.isInteger(port) && port >= (allowZero ? 0 : 1) && port <= 65535 ? port : 0;
}
function isLoopbackHost(host) {
  const value = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (value === "localhost" || value === "::1" || value === "0:0:0:0:0:0:0:1") return true;
  const v4 = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  // 127.0.0.0/8 only, each octet a plain decimal (no 0x7f / 0177 forms).
  return Boolean(v4) && Number(v4[1]) === 127 &&
    v4.slice(1).every((octet) => String(Number(octet)) === octet && Number(octet) <= 255);
}
function safeDecodeURIComponent(value) {
  // A malformed % escape in a cookie must never throw URIError out of
  // the gateway handler: that crashed the main process and orphaned
  // every detached dev server it managed (MiniMax C3).
  try { return decodeURIComponent(String(value || "")); } catch { return ""; }
}
function exposureFor(address) {
  const value = String(address || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (isLoopbackHost(value)) return "localhost";
  if (value === "0.0.0.0" || value === "::" || value === "*" || value === "") return "all-interfaces";
  return "network";
}
function splitAddressPort(value) {
  const raw = String(value || "").trim();
  const bracket = raw.match(/^\[([^\]]+)\]:(\d+)$/);
  if (bracket) return { address: bracket[1], port: Number(bracket[2]) };
  const index = raw.lastIndexOf(":");
  if (index < 0) return { address: raw, port: 0 };
  return { address: raw.slice(0, index), port: Number(raw.slice(index + 1)) };
}
function normalizeListener(entry) {
  const port = validPort(entry && entry.port);
  if (!port) return null;
  const address = cleanText(entry.address || "127.0.0.1", 80) || "127.0.0.1";
  const pid = Number(entry.pid) > 0 ? Number(entry.pid) : null;
  return {
    protocol: cleanText(entry.protocol || "tcp", 12).toLowerCase(),
    address, port, pid,
    process: cleanText(entry.process || "", 120),
    exposure: exposureFor(address),
    url: `http://127.0.0.1:${port}`,
    permissionNote: pid ? "" : "Process owner hidden by OS permissions."
  };
}
function dedupeListeners(list) {
  const seen = new Map();
  for (const item of list.map(normalizeListener).filter(Boolean)) {
    const key = `${item.protocol}|${item.address}|${item.port}|${item.pid || ""}`;
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()].sort((a, b) => a.port - b.port || a.address.localeCompare(b.address)).slice(0, 1000);
}
function parseSs(output) {
  const rows = [];
  for (const line of String(output || "").split(/\r?\n/)) {
    const match = line.trim().match(/^(tcp|udp)\S*\s+\S+\s+\d+\s+\d+\s+(\S+)\s+\S+(?:\s+users:\(\("([^"]+)",pid=(\d+)[^)]*\)\))?/i);
    if (!match) continue;
    const { address, port } = splitAddressPort(match[2]);
    rows.push({ protocol: match[1], address, port, process: match[3] || "", pid: match[4] || null });
  }
  return dedupeListeners(rows);
}
function parseNetstat(output) {
  const rows = [];
  for (const line of String(output || "").split(/\r?\n/)) {
    const match = line.trim().match(/^(tcp|udp)\S*\s+\d+\s+\d+\s+(\S+)\s+\S+\s+(?:LISTEN(?:ING)?\s*)?(\d+)?(?:\/(.+))?$/i);
    if (!match) continue;
    const { address, port } = splitAddressPort(match[2]);
    rows.push({ protocol: match[1], address, port, pid: match[3] || null, process: match[4] || "" });
  }
  return dedupeListeners(rows);
}
function parseLsof(output) {
  const rows = [];
  for (const line of String(output || "").split(/\r?\n/).slice(1)) {
    const match = line.match(/^(\S+)\s+(\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(TCP|UDP)\s+(\S+)\s+\(LISTEN\)/i);
    if (!match) continue;
    const { address, port } = splitAddressPort(match[4]);
    rows.push({ process: match[1], pid: match[2], protocol: match[3], address, port });
  }
  return dedupeListeners(rows);
}
function parseWindowsJson(output) {
  let parsed;
  try { parsed = JSON.parse(String(output || "[]")); } catch { return []; }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return dedupeListeners(rows.map((row) => ({
    protocol: "tcp", address: row.LocalAddress, port: row.LocalPort,
    pid: row.OwningProcess, process: row.ProcessName
  })));
}
function parseCommand(command) {
  const raw = String(command || "").trim().slice(0, 1000);
  if (!raw) throw new Error("Dev server command is required.");
  if (/[\r\n;&|<>`$()]/.test(raw)) throw new Error("Shell operators are not allowed. Enter one direct command.");
  const tokens = [];
  let current = "", quote = "";
  for (const char of raw) {
    if (quote) {
      if (char === quote) quote = "";
      else current += char;
    } else if (char === '"' || char === "'") quote = char;
    else if (/\s/.test(char)) {
      if (current) { tokens.push(current); current = ""; }
    } else current += char;
  }
  if (quote) throw new Error("Command has an unmatched quote.");
  if (current) tokens.push(current);
  if (!tokens.length || tokens.length > 40) throw new Error("Command is invalid.");
  if (/[/\\]/.test(tokens[0])) {
    throw new Error("Path-qualified executables are blocked; use the bare tool name so PATH resolution applies.");
  }
  const executable = path.basename(tokens[0]).toLowerCase().replace(/\.(exe|cmd|bat)$/i, "");
  if (executable === "npx") {
    throw new Error("npx downloads and runs remote code and is blocked; use an installed project script.");
  }
  if (!DEV_EXECUTABLES.has(executable)) {
    throw new Error(`Executable "${executable}" is not in the dev-server allowlist.`);
  }
  const violation = inlineCodeViolation(executable, tokens.slice(1), { allowPythonModules: ["http.server"] });
  if (violation) throw new Error(violation);
  if (tokens.slice(1).some((t) => SECRET_TOKEN_RE.test(t))) {
    throw new Error("Dev server commands naming secret files are blocked.");
  }
  // HOST=127.0.0.1 is forced in the environment, but an explicit
  // --host 0.0.0.0 / -H 0.0.0.0 (vite, next dev, …) overrides it
  // and exposes the dev server on the LAN. Loopback only.
  const rest = tokens.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    let host = null;
    if (["--host","--hostname","-H","--bind","-b","-h","-a","--address","--interface","--listen"].includes(arg)) host = rest[i + 1] ?? "";
    else if (arg.startsWith("--host=")) host = arg.slice(7);
    else if (arg.startsWith("--hostname=")) host = arg.slice(11);
    else if (arg.startsWith("--bind=")) host = arg.slice(7);
    else if (arg.startsWith("--address=")) host = arg.slice(10);
    else if (arg.startsWith("--interface=")) host = arg.slice(12);
    else if (arg.startsWith("--listen=")) host = arg.slice(9);
    else if (/^-[Hhba].+/.test(arg)) host = arg.slice(2);
    if (host !== null && !["127.0.0.1", "localhost", "::1", "[::1]"].includes(String(host).toLowerCase())) {
      throw new Error("Dev servers bind loopback only; --host/-H must be 127.0.0.1 or localhost (bare --host exposes the LAN and is blocked).");
    }
  }
  const outArgs = tokens.slice(1);
  // python -m http.server binds all interfaces by default; force loopback.
  const isHttpServer = ["python","python3","py"].includes(executable) &&
    outArgs.some((a) => a === "http.server" || /^-mhttp\.server$/.test(a) || /^-[A-Za-z]*mhttp\.server$/.test(a));
  if (isHttpServer && !outArgs.some((a) => a === "-b" || a === "--bind" || a.startsWith("--bind=") || /^-b.+/.test(a))) {
    outArgs.push("--bind", "127.0.0.1");
  }
  return { executable: tokens[0], name: executable, args: outArgs, display: raw };
}
function redactLog(value) {
  return String(value || "")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]+/gi, "$1[redacted]")
    .replace(/\b(token|secret|password|api[_-]?key)\s*[:=]\s*[^\s]+/gi, "$1=[redacted]")
    .slice(0, 4000);
}
function hashSecret(value) { return crypto.createHash("sha256").update(String(value || "")).digest("hex"); }
function safeTokenEqual(provided, expectedHash) {
  if (!provided || !expectedHash) return false;
  const left = Buffer.from(hashSecret(provided), "hex");
  const right = Buffer.from(expectedHash, "hex");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

class PortManager {
  constructor(options = {}) {
    this.platform = options.platform || process.platform;
    this.execFile = options.execFile || childProcess.execFile;
    this.spawn = options.spawn || childProcess.spawn;
    this.fs = options.fs || fs;
    this.onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};
    this.confirmAction = typeof options.confirmAction === "function" ? options.confirmAction : null;
    this.approvalGeneration = 0;
    this.approvalAttempts = [];
    this.servers = new Map();
    this.forwards = new Map();
    this.auditLog = [];
    this.healthTimers = new Map();
    this.sockets = new Set();
    this.workspaceRoots = Array.isArray(options.workspaceRoots) ? options.workspaceRoots.slice(0, 50) : [];
    this.killSwitchTimeoutMs = Math.max(100, Number(options.killSwitchTimeoutMs) || 6000);
    this.pendingApprovals = new Set();
  }
  audit(action, detail = {}) {
    const entry = {
      id: crypto.randomUUID(), at: Date.now(), action: cleanText(action, 80),
      scope: cleanText(detail.scope || "localhost", 40),
      port: validPort(detail.port, { allowZero: true }) || null,
      targetPort: validPort(detail.targetPort, { allowZero: true }) || null,
      decision: cleanText(detail.decision || "allowed", 40),
      message: cleanText(detail.message || "", 240)
    };
    this.auditLog.unshift(entry);
    this.auditLog = this.auditLog.slice(0, MAX_AUDIT);
    this.onEvent({ type: "ports-audit", entry });
    return entry;
  }
  async requireNativeApproval(action, detail = {}) {
    const now = Date.now();
    this.approvalAttempts = this.approvalAttempts.filter((at) => now - at < 60000);
    if (this.approvalAttempts.length >= 20) throw new Error("Too many port approval requests; wait and try again.");
    this.approvalAttempts.push(now);
    if (!this.confirmAction) {
      this.audit(action, { ...detail, decision: "denied", message: "Native approval unavailable" });
      throw new Error("Native main-process approval is unavailable; action denied (fail-closed).");
    }
    const generation = this.approvalGeneration;
    // One pending dialog per identical action: a replayed/burst
    // request cannot stack dialogs and harvest a stray approval.
    const approvalKey = `${action}|${JSON.stringify(detail.args || {})}`;
    if (this.pendingApprovals.has(approvalKey)) {
      throw new Error("An identical port approval is already pending.");
    }
    this.pendingApprovals.add(approvalKey);
    let confirmed = false;
    try {
      confirmed = await this.confirmAction({
        scope: "ports", action, nonce: crypto.randomUUID(),
        reason: detail.reason || "This port action needs your approval.",
        args: detail.args || {}
      }) === true;
    } catch { confirmed = false; } finally { this.pendingApprovals.delete(approvalKey); }
    if (!confirmed || generation !== this.approvalGeneration) {
      this.audit(action, { ...detail, decision: "denied", message: generation !== this.approvalGeneration ? "Approval invalidated by kill switch" : "Denied in native dialog" });
      throw new Error("Port action denied in native approval dialog.");
    }
    this.audit(action, { ...detail, decision: "approved", message: "Approved once in native main-process dialog" });
  }
  runFile(file, args, timeout = 6000) {
    return new Promise((resolve, reject) => {
      this.execFile(file, args, { timeout, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
        if (error) { error.stdout = stdout; error.stderr = stderr; reject(error); }
        else resolve(String(stdout || ""));
      });
    });
  }
  async listListeningPorts() {
    let listeners = [], source = "", permissionNote = "";
    try {
      if (this.platform === "win32") {
        source = "Get-NetTCPConnection";
        const script = "Get-NetTCPConnection -State Listen | ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; [pscustomobject]@{LocalAddress=$_.LocalAddress;LocalPort=$_.LocalPort;OwningProcess=$_.OwningProcess;ProcessName=if($p){$p.ProcessName}else{''}} } | ConvertTo-Json -Compress";
        listeners = parseWindowsJson(await this.runFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]));
      } else if (this.platform === "darwin") {
        source = "lsof";
        listeners = parseLsof(await this.runFile("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"]));
      } else {
        source = "ss";
        try { listeners = parseSs(await this.runFile("ss", ["-H", "-ltnp"])); }
        catch (error) {
          if (error.code !== "ENOENT") throw error;
          source = "netstat";
          listeners = parseNetstat(await this.runFile("netstat", ["-ltnp"]));
        }
      }
    } catch (error) {
      permissionNote = this.platform === "win32"
        ? "Windows could not list every listener. Run AgentForge with normal user permissions and check PowerShell policy."
        : "The OS did not expose the full listener list. Process names for other users may require administrator/root permission.";
      this.audit("ports-list", { decision: "error", message: error.message });
      return { ok: false, source, listeners: [], permissionNote, error: cleanText(error.message, 240), checkedAt: Date.now() };
    }
    if (listeners.some((item) => !item.pid)) permissionNote = "Some process owners are hidden by OS permissions.";
    this.audit("ports-list", { message: `${listeners.length} listening TCP ports` });
    return { ok: true, source, listeners, permissionNote, checkedAt: Date.now() };
  }
  healthCheck(options = {}) {
    const port = validPort(options.port);
    const host = cleanText(options.host || "127.0.0.1", 80);
    const protocol = options.protocol === "http" ? "http" : "tcp";
    const timeoutMs = Math.min(10000, Math.max(250, Number(options.timeoutMs) || 2500));
    if (!port) return Promise.reject(new Error("A valid port is required."));
    if (!isLoopbackHost(host)) return Promise.reject(new Error("Health checks are localhost-only."));
    const started = Date.now();
    if (protocol === "tcp") {
      return new Promise((resolve) => {
        const socket = net.connect({ host, port });
        this.sockets.add(socket);
        const done = (ok, error = "") => {
          this.sockets.delete(socket); socket.destroy();
          resolve({ ok, protocol, host, port, latencyMs: Date.now() - started, error, checkedAt: Date.now() });
        };
        socket.setTimeout(timeoutMs);
        socket.once("connect", () => done(true));
        socket.once("timeout", () => done(false, "Timed out"));
        socket.once("error", (error) => done(false, cleanText(error.message, 160)));
      });
    }
    const requestPath = String(options.path || "/").startsWith("/") ? String(options.path || "/").slice(0, 500) : "/";
    return new Promise((resolve) => {
      const request = http.get({ host, port, path: requestPath, timeout: timeoutMs, headers: { "User-Agent": "AgentForge health check" } }, (response) => {
        response.resume();
        response.once("end", () => resolve({
          ok: response.statusCode >= 200 && response.statusCode < 500, protocol, host, port,
          status: response.statusCode, latencyMs: Date.now() - started, checkedAt: Date.now()
        }));
      });
      request.once("timeout", () => { request.destroy(); resolve({ ok: false, protocol, host, port, latencyMs: Date.now() - started, error: "Timed out", checkedAt: Date.now() }); });
      request.once("error", (error) => resolve({ ok: false, protocol, host, port, latencyMs: Date.now() - started, error: cleanText(error.message, 160), checkedAt: Date.now() }));
    });
  }
  validateCwd(cwd, extraRoots) {
    const value = cleanText(cwd, 1000);
    // Use the target platform's path rules (long/non-ASCII Windows
    // paths, drive letters, UNC) even when tests run on Linux.
    const pathImpl = this.platform === "win32" ? path.win32 : path;
    if (!value || !pathImpl.isAbsolute(value)) throw new Error("Choose an absolute project folder.");
    if (hasWindowsAlias(value) || /^\\\\/.test(value)) {
      throw new Error("Project folder uses a blocked path form (UNC/ADS/device/trailing dot).");
    }
    const resolved = pathImpl.resolve(value);
    const blocked = this.platform === "win32"
      ? /^[a-z]:\\(windows|program files|program files \(x86\))($|\\)/i
      : /^\/(etc|usr|sys|proc|dev|boot|sbin|bin)($|\/)/;
    if (blocked.test(resolved)) throw new Error("That system folder cannot be used for a dev server.");
    let stat;
    try { stat = this.fs.statSync(resolved); }
    catch { throw new Error("Project folder does not exist or is not a directory."); }
    if (!stat.isDirectory()) throw new Error("Project folder does not exist or is not a directory.");
    // Resolve symlinks/junctions: a link inside a project must not
    // smuggle a system folder (or escape configured roots) past the
    // checks above, which only saw the renderer-supplied spelling.
    let real = resolved;
    try { real = this.fs.realpathSync(resolved); } catch { /* stat already proved it exists */ }
    if (blocked.test(real)) throw new Error("That system folder cannot be used for a dev server.");
    if (real === pathImpl.parse(real).root) throw new Error("Choose a project folder, not a filesystem root.");
    const roots = [...this.workspaceRoots,
      ...(Array.isArray(extraRoots) ? extraRoots.slice(0, 50) : [])]
      .map((root) => { try { return this.fs.realpathSync(String(root)); } catch { return ""; } })
      .filter(Boolean);
    if (!roots.length) {
      throw new Error("No workspace root is configured, so the dev server was not started (fail-closed). Add a workspace root in Settings or Code Studio project settings.");
    }
    if (!roots.some((root) => isInsideRoot(real, root))) {
      throw new Error("Project folder is outside the configured workspace roots.");
    }
    return real;
  }
  appendLog(record, stream, chunk) {
    const text = redactLog(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk);
    for (const line of text.split(/\r?\n/).filter(Boolean)) {
      record.logs.push({ at: Date.now(), stream, line: line.slice(0, 1000) });
    }
    record.logs = record.logs.slice(-MAX_LOG_LINES);
    while (record.logs.reduce((sum, item) => sum + item.line.length, 0) > MAX_LOG_CHARS) record.logs.shift();
    this.onEvent({ type: "ports-log", id: record.id, kind: record.kind });
  }
  publicServer(record) {
    return {
      id: record.id, kind: record.kind, name: record.name, command: record.command,
      cwd: record.cwd, port: record.port, pid: record.child ? record.child.pid : null,
      status: record.status, startedAt: record.startedAt, stoppedAt: record.stoppedAt || 0,
      exitCode: record.exitCode, url: record.port ? `http://127.0.0.1:${record.port}` : "",
      logs: record.logs.slice(-100)
    };
  }
  async startDevServer(options = {}) {
    if (this.servers.size >= MAX_SERVERS) throw new Error("Dev server limit reached.");
    const parsed = parseCommand(options.command);
    const cwd = this.validateCwd(options.cwd, options.workspaceRoots);
    validatePathArgs({ args: parsed.args }, cwd,
      [...this.workspaceRoots, ...(Array.isArray(options.workspaceRoots) ? options.workspaceRoots : [])]);
    const port = validPort(options.port, { allowZero: true });
    await this.requireNativeApproval("start-dev-server", {
      port, reason: "Start this exact dev-server command on localhost.",
      args: { command: parsed.display, cwd, port }
    });
    const id = crypto.randomUUID();
    // Dev servers get the same secret/code-hook-stripped environment
    // as the code runner, never the full main-process environment.
    const env = { ...cleanEnv(process.env), HOST: "127.0.0.1", FORCE_COLOR: "0", NO_COLOR: "1" };
    if (port) env.PORT = String(port);
    const executable = this.platform === "win32" && ["npm", "pnpm", "yarn"].includes(path.basename(parsed.executable).toLowerCase())
      ? `${parsed.executable}.cmd` : parsed.executable;
    const child = this.spawn(executable, parsed.args, {
      cwd, env, shell: false, windowsHide: true,
      detached: this.platform !== "win32", stdio: ["ignore", "pipe", "pipe"]
    });
    const record = {
      id, kind: "dev-server", name: cleanText(options.name || parsed.display, 100),
      command: parsed.display, cwd, port, child, status: "starting",
      startedAt: Date.now(), stoppedAt: 0, exitCode: null, logs: [], stopTimer: null
    };
    this.servers.set(id, record);
    child.stdout?.on("data", (chunk) => this.appendLog(record, "stdout", chunk));
    child.stderr?.on("data", (chunk) => this.appendLog(record, "stderr", chunk));
    child.once("spawn", () => { record.status = "running"; this.onEvent({ type: "ports-status", id }); });
    child.once("error", (error) => {
      record.status = "error"; record.stoppedAt = Date.now();
      this.appendLog(record, "stderr", error.message);
      this.audit("dev-server-error", { port, decision: "error", message: error.message });
    });
    child.once("exit", (code, signal) => {
      record.status = record.status === "stopping" ? "stopped" : "exited";
      record.exitCode = code; record.signal = signal || ""; record.stoppedAt = Date.now(); if (child) child._agentForgeExitedAt = Date.now();
      if (record.stopTimer) clearTimeout(record.stopTimer);
      this.audit("dev-server-exit", { port, message: `${record.name} exit ${code == null ? signal : code}` });
      this.onEvent({ type: "ports-status", id });
    });
    this.audit("dev-server-start", { port, message: record.name });
    return this.publicServer(record);
  }
  killChildTree(child, force = false) {
    // Even when the direct child already exited, its process group /
    // tree may still hold grandchildren (e.g. a dev server that forked
    // a watcher then died). Always signal the group/tree; gating on
    // exitCode/killed orphaned those grandchildren (2026-12-17).
    if (!child || !child.pid) return;
    // PID-reuse grace (both platforms): exited parents are tree-killed
    // only briefly after exit; a missing exitedAt starts the window
    // at first observation instead of orphaning grandchildren.
    const exited = (child.exitCode !== null && child.exitCode !== undefined) || child.signalCode;
    if (exited) {
      if (!child._agentForgeExitedAt) child._agentForgeExitedAt = Date.now();
      if (Date.now() - child._agentForgeExitedAt > 5000) return;
    }
    try {
      if (this.platform === "win32" && child.pid) {
        const killer = this.spawn("taskkill.exe", ["/PID", String(child.pid), "/T", ...(force ? ["/F"] : [])], { shell: false, windowsHide: true, stdio: "ignore" });
        killer.once("error", () => { try { child.kill(force ? "SIGKILL" : "SIGTERM"); } catch { /* exited */ } });
      } else if (child.pid) {
        try { process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM"); }
        catch { child.kill(force ? "SIGKILL" : "SIGTERM"); }
      }
    } catch { /* Process may already have exited. */ }
  }
  async stopRecord(record, reason = "stopped") {
    // Concurrent stopDevServer/stopForward/killSwitch calls join one
    // stop instead of racing timers and status writes.
    if (record && record.stopPromise) return record.stopPromise;
    const promise = this.stopRecordOnce(record, reason);
    if (record) {
      record.stopPromise = promise;
      promise.catch(() => {}).finally(() => {
        if (record.stopPromise === promise) record.stopPromise = null;
      });
    }
    return promise;
  }
  async stopRecordOnce(record, reason = "stopped") {
    if (!record || !record.child) {
      if (record) { record.status = "stopped"; record.stoppedAt = Date.now(); }
      return record ? this.publicServer(record) : null;
    }
    // exitCode stays null when the parent died by signal; checking it
    // alone sent signal-killed parents down the slow path waiting for
    // an "exit" event that had already fired.
    if (record.child.exitCode !== null || record.child.signalCode) {
      // Parent already exited: still reap any orphaned grandchildren
      // in its process group / tree, then settle without hanging on
      // pipes they may hold.
      this.killChildTree(record.child, false);
      await new Promise((resolve) => setTimeout(resolve, 300));
      this.killChildTree(record.child, true);
      record.status = "stopped"; record.stoppedAt = Date.now();
      this.audit(`${record.kind}-stop`, { port: record.port, message: `${record.name}: ${reason} (parent already exited)` });
      return this.publicServer(record);
    }
    record.status = "stopping";
    this.killChildTree(record.child, false);
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) { settled = true; clearTimeout(timer); clearInterval(poll); resolve(); }
      };
      // Hard settle: SIGTERM, escalate to SIGKILL after 2.5s, and
      // resolve 700ms later even if no exit event ever arrives (a
      // pipe-holding grandchild must not hang the stop forever).
      const timer = setTimeout(() => { this.killChildTree(record.child, true); setTimeout(finish, 700); }, 2500);
      const poll = setInterval(() => {
        if (record.child.exitCode !== null || record.child.signalCode) finish();
      }, 50);
      record.child.once("exit", finish);
    });
    // Parent exit must not cancel escalation: grandchildren that
    // ignored SIGTERM may still hold the group. Force-kill it shortly
    // after, whether or not the exit event was what settled us.
    setTimeout(() => this.killChildTree(record.child, true), 300);
    const stillAlive = record.child.exitCode === null && !record.child.signalCode &&
      (() => { try { process.kill(record.child.pid, 0); return true; }
        catch (error) { return Boolean(error && error.code === "EPERM"); } })();
    record.status = stillAlive ? "stop-timeout" : "stopped"; record.stoppedAt = Date.now();
    this.audit(`${record.kind}-stop`, { port: record.port, message: `${record.name}: ${reason}${stillAlive ? " (still alive after deadline; forced tree kill sent)" : ""}` });
    return this.publicServer(record);
  }
  async stopDevServer(id) {
    const record = this.servers.get(String(id || ""));
    if (!record) throw new Error("Dev server not found.");
    const result = await this.stopRecord(record);
    this.servers.delete(record.id);
    return result;
  }
  publicForward(record) {
    return {
      id: record.id, kind: record.kind, scope: record.scope, listenHost: record.listenHost,
      listenPort: record.listenPort, targetHost: "127.0.0.1", targetPort: record.targetPort,
      status: record.status, startedAt: record.startedAt, expiresAt: record.expiresAt,
      authRequired: record.authRequired, connections: record.connections,
      url: record.listenPort ? `http://${record.scope === "localhost" ? "127.0.0.1" : "DESKTOP-LAN-IP"}:${record.listenPort}` : "",
      remoteHost: record.remoteHost || "", remotePort: record.remotePort || 0,
      logs: record.logs ? record.logs.slice(-50) : []
    };
  }
  scheduleExpiry(record, minutes, maxMinutes) {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value <= 0) return 0;
    const bounded = Math.min(maxMinutes, Math.max(1, value));
    record.expiresAt = Date.now() + bounded * 60000;
    record.expiryTimer = setTimeout(() => {
      this.stopForward(record.id, "expired").catch(() => {});
    }, bounded * 60000);
    record.expiryTimer.unref?.();
    return record.expiresAt;
  }
  async startForward(options = {}) {
    if (this.forwards.size >= MAX_FORWARDS) throw new Error("Forward limit reached.");
    const targetPort = validPort(options.targetPort);
    const listenPort = validPort(options.listenPort, { allowZero: true });
    const scope = ["localhost", "lan", "public"].includes(options.scope) ? options.scope : "localhost";
    if (!targetPort) throw new Error("A valid target port is required.");
    if (scope !== "localhost") {
      if (!Number(options.expiresMinutes) || Number(options.expiresMinutes) > 60) {
        throw new Error("LAN/public exposure requires an expiry of 1–60 minutes.");
      }
      await this.requireNativeApproval("start-authenticated-gateway", {
        scope, port: listenPort, targetPort,
        reason: "Expose this localhost service through an authenticated, expiring gateway.",
        args: { scope, listenPort, targetPort, expiresMinutes: Number(options.expiresMinutes) }
      });
    }
    const id = crypto.randomUUID();
    const record = {
      id, kind: scope === "localhost" ? "local-forward" : "authenticated-gateway",
      scope, targetPort, listenPort, listenHost: scope === "localhost" ? "127.0.0.1" : "0.0.0.0",
      status: "starting", startedAt: Date.now(), expiresAt: 0, authRequired: scope !== "localhost",
      connections: 0, sockets: new Set(), rate: new Map(), logs: []
    };
    let token = "";
    if (record.authRequired) {
      // The gateway token is always generated natively; a renderer-
      // supplied token is ignored so it can never be chosen or known.
      token = crypto.randomBytes(32).toString("base64url");
      record.tokenHash = hashSecret(token);
    }
    const server = scope === "localhost"
      ? net.createServer((socket) => {
          try { this.handleTcpForward(record, socket); }
          catch { socket.destroy(); }
        })
      : http.createServer((request, response) => {
          // No gateway exception may escape into the main process.
          try { this.handleHttpGateway(record, request, response); }
          catch {
            try {
              if (!response.headersSent) response.writeHead(400, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
              response.end("Bad request.");
            } catch { response.destroy(); }
          }
        });
    record.server = server;
    server.maxConnections = 100;
    if (scope !== "localhost") {
      server.headersTimeout = 10000;
      server.requestTimeout = 120000;
      server.keepAliveTimeout = 5000;
      server.on("clientError", (_error, socket) => { try { socket.destroy(); } catch { /* Gone. */ } });
    }
    server.on("connection", (socket) => {
      record.sockets.add(socket); this.sockets.add(socket);
      socket.once("close", () => { record.sockets.delete(socket); this.sockets.delete(socket); });
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(listenPort, record.listenHost, resolve);
    });
    record.listenPort = server.address().port;
    record.status = "running";
    this.forwards.set(id, record);
    this.scheduleExpiry(record, options.expiresMinutes, scope === "localhost" ? 480 : 60);
    this.audit("forward-start", { scope, port: record.listenPort, targetPort, message: record.authRequired ? "Authenticated gateway" : "Localhost forward" });
    const result = this.publicForward(record);
    if (token) result.token = token; // Returned once to the approving user; never stored or audited.
    return result;
  }
  handleTcpForward(record, socket) {
    record.connections += 1;
    const upstream = net.connect({ host: "127.0.0.1", port: record.targetPort });
    record.sockets.add(upstream); this.sockets.add(upstream);
    const cleanup = () => { record.sockets.delete(upstream); this.sockets.delete(upstream); socket.destroy(); upstream.destroy(); };
    socket.setTimeout(120000, cleanup); upstream.setTimeout(120000, cleanup);
    socket.once("error", cleanup); upstream.once("error", cleanup);
    socket.pipe(upstream); upstream.pipe(socket);
  }
  rateLimited(record, ip, authFailure = false) {
    const now = Date.now();
    const key = `${ip}|${authFailure ? "auth" : "request"}`;
    const hits = (record.rate.get(key) || []).filter((at) => now - at < 60000);
    hits.push(now); record.rate.set(key, hits);
    return hits.length > (authFailure ? 10 : 180);
  }
  handleHttpGateway(record, request, response) {
    const ip = request.socket.remoteAddress || "unknown";
    record.connections += 1;
    if (record.expiresAt && Date.now() > record.expiresAt) {
      response.writeHead(410, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
      response.end("AgentForge gateway expired."); return;
    }
    if (this.rateLimited(record, ip)) {
      response.writeHead(429, { "Content-Type": "text/plain", "Retry-After": "60", "Cache-Control": "no-store" });
      response.end("Rate limit exceeded."); return;
    }
    let url;
    try { url = new URL(request.url || "/", "http://agentforge.local"); }
    catch { response.writeHead(400); response.end("Bad request."); return; }
    const queryToken = url.searchParams.get("agentforge_token") || "";
    const bearer = String(request.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const headerToken = String(request.headers["x-agentforge-token"] || "");
    const cookie = String(request.headers.cookie || "").match(/(?:^|;\s*)agentforge_gateway=([^;]+)/)?.[1] || "";
    const provided = bearer || headerToken || queryToken || safeDecodeURIComponent(cookie);
    if (!safeTokenEqual(provided, record.tokenHash)) {
      const limited = this.rateLimited(record, ip, true);
      this.audit("gateway-auth", { scope: record.scope, port: record.listenPort, targetPort: record.targetPort, decision: limited ? "rate-limited" : "denied", message: "Invalid or missing token" });
      response.writeHead(limited ? 429 : 401, {
        "Content-Type": "text/plain", "Cache-Control": "no-store",
        "WWW-Authenticate": "Bearer realm=\"AgentForge gateway\""
      });
      response.end("Authentication required."); return;
    }
    if (queryToken) {
      url.searchParams.delete("agentforge_token");
      response.writeHead(303, {
        Location: `${url.pathname}${url.search}`,
        "Set-Cookie": `agentforge_gateway=${encodeURIComponent(queryToken)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.max(1, Math.floor((record.expiresAt - Date.now()) / 1000))}`,
        "Cache-Control": "no-store"
      });
      response.end(); return;
    }
    const headers = { ...request.headers };
    delete headers.authorization; delete headers["x-agentforge-token"]; delete headers.cookie;
    // Hop-by-hop headers must not be forwarded verbatim.
    for (const name of ["connection", "keep-alive", "proxy-authenticate",
      "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]) {
      delete headers[name];
    }
    headers.host = `127.0.0.1:${record.targetPort}`;
    headers["x-forwarded-for"] = ip;
    headers["x-forwarded-proto"] = "http";
    const declaredLength = Number(request.headers["content-length"]);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_GATEWAY_REQUEST_BYTES) {
      // Keep the socket alive while draining the unread body: closing it
      // with inbound bytes queued makes Windows send RST and drop the 413.
      response.writeHead(413, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
      response.end("Request body too large.");
      request.resume(); return;
    }
    const upstream = http.request({
      host: "127.0.0.1", port: record.targetPort, method: request.method,
      path: `${url.pathname}${url.search}`, headers, timeout: 30000
    }, (upstreamResponse) => {
      const responseHeaders = { ...upstreamResponse.headers };
      for (const name of ["connection", "keep-alive", "transfer-encoding", "upgrade"]) {
        delete responseHeaders[name];
      }
      response.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
      let responseBytes = 0;
      upstreamResponse.on("data", (chunk) => {
        responseBytes += chunk.length;
        if (responseBytes > MAX_GATEWAY_RESPONSE_BYTES) {
          upstreamResponse.destroy(); response.destroy();
        }
      });
      upstreamResponse.once("error", () => response.destroy());
      upstreamResponse.pipe(response);
    });
    upstream.once("timeout", () => upstream.destroy(new Error("Upstream timed out")));
    upstream.once("error", () => {
      if (!response.headersSent) response.writeHead(502, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
      if (!response.writableEnded) response.end("Local service unavailable.");
    });
    // Bounded request body: count while streaming, abort past the cap
    // instead of proxying an unbounded upload to the local service.
    let requestBytes = 0;
    let tooLarge = false;
    request.on("data", (chunk) => {
      if (tooLarge) return;
      requestBytes += chunk.length;
      if (requestBytes > MAX_GATEWAY_REQUEST_BYTES) {
        tooLarge = true;
        upstream.destroy();
        if (!response.headersSent) response.writeHead(413, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
        if (!response.writableEnded) response.end("Request body too large.");
        // Drain and discard the rest instead of resetting the socket
        // mid-response (Windows drops the response on RST).
        request.resume();
      }
    });
    request.once("error", () => upstream.destroy());
    response.once("close", () => upstream.destroy());
    request.pipe(upstream);
  }
  async startSshTunnel(options = {}) {
    if (this.forwards.size >= MAX_FORWARDS) throw new Error("Forward limit reached.");
    const targetPort = validPort(options.targetPort);
    const remotePort = validPort(options.remotePort);
    const host = cleanText(options.host, 255);
    const user = cleanText(options.user, 80);
    const expires = Number(options.expiresMinutes);
    if (!targetPort || !remotePort) throw new Error("Valid local and remote ports are required.");
    if (!/^[A-Za-z0-9.-]+$/.test(host) || host.startsWith("-")) throw new Error("SSH host is invalid.");
    if (user && !/^[A-Za-z0-9._-]+$/.test(user)) throw new Error("SSH user is invalid.");
    if (!expires || expires > 480) throw new Error("SSH tunnel expiry must be 1–480 minutes.");
    // Host-key verification is strict by default: an unknown host
    // fails instead of silently trusting whatever answered first
    // (TOFU MITM). Trust-on-first-use is available only as an
    // explicit opt-in that is spelled out in the native dialog.
    const acceptNewHostKey = options.acceptNewHostKey === true;
    const args = [
      "-N", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes",
      "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3",
      "-o", `StrictHostKeyChecking=${acceptNewHostKey ? "accept-new" : "yes"}`,
      "-o", "UpdateHostKeys=no",
      "-o", "ForwardAgent=no", "-o", "ForwardX11=no",
      "-R", `127.0.0.1:${remotePort}:127.0.0.1:${targetPort}`
    ];
    let identity = "";
    if (options.identityFile) {
      identity = path.resolve(cleanText(options.identityFile, 1000));
      if (hasWindowsAlias(identity)) throw new Error("SSH identity file uses a blocked path form.");
      let realIdentity;
      try { realIdentity = this.fs.realpathSync(identity); }
      catch { throw new Error("SSH identity file does not exist."); }
      if (!this.fs.statSync(realIdentity).isFile()) throw new Error("SSH identity file does not exist.");
      const home = os.homedir();
      if (home && !isInsideRoot(realIdentity, home)) {
        throw new Error("SSH identity file must be inside your home folder.");
      }
      identity = realIdentity;
      args.push("-i", identity, "-o", "IdentitiesOnly=yes");
    }
    args.push(user ? `${user}@${host}` : host);
    await this.requireNativeApproval("start-ssh-tunnel", {
      scope: "ssh", port: remotePort, targetPort,
      reason: acceptNewHostKey
        ? "Start this SSH tunnel and TRUST this host key on first use (accept-new). Only approve if you verified the host fingerprint out of band; a network attacker could otherwise impersonate the host."
        : "Start this SSH tunnel with a remote localhost-only bind. The host key must already be in your known_hosts (strict checking).",
      args: { host, user, remotePort, targetPort, expiresMinutes: expires, acceptNewHostKey, identityFile: identity || "" }
    });
    const child = this.spawn("ssh", args, {
      shell: false, windowsHide: true, detached: this.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: cleanEnv(process.env, { allow: ["SSH_AUTH_SOCK"] })
    });
    const record = {
      id: crypto.randomUUID(), kind: "ssh-tunnel", scope: "ssh", targetPort,
      listenHost: "127.0.0.1", listenPort: 0, remoteHost: host, remotePort,
      status: "starting", startedAt: Date.now(), expiresAt: 0, authRequired: true,
      connections: 0, sockets: new Set(), rate: new Map(), logs: [], child,
      name: `SSH tunnel ${remotePort} → ${targetPort}`, command: "ssh -R (remote localhost only)", cwd: ""
    };
    this.forwards.set(record.id, record);
    child.stdout?.on("data", (chunk) => this.appendLog(record, "stdout", chunk));
    child.stderr?.on("data", (chunk) => this.appendLog(record, "stderr", chunk));
    child.once("spawn", () => { record.status = "running"; this.onEvent({ type: "ports-status", id: record.id }); });
    child.once("error", (error) => { record.status = "error"; this.appendLog(record, "stderr", error.message); });
    child.once("exit", (code) => {
      record.status = record.status === "stopping" ? "stopped" : "exited";
      record.exitCode = code; this.onEvent({ type: "ports-status", id: record.id });
    });
    this.scheduleExpiry(record, expires, 480);
    this.audit("ssh-tunnel-start", { scope: "ssh", port: remotePort, targetPort, message: "Remote bind is localhost only" });
    return this.publicForward(record);
  }
  async stopForward(id, reason = "revoked") {
    const record = this.forwards.get(String(id || ""));
    if (!record) throw new Error("Forward or tunnel not found.");
    if (record.stopForwardPromise) return record.stopForwardPromise;
    const promise = this.stopForwardOnce(record, reason);
    record.stopForwardPromise = promise;
    promise.catch(() => {}).finally(() => {
      if (record.stopForwardPromise === promise) record.stopForwardPromise = null;
    });
    return promise;
  }
  async stopForwardOnce(record, reason = "revoked") {
    record.status = "stopping";
    if (record.expiryTimer) clearTimeout(record.expiryTimer);
    if (record.child) await this.stopRecord(record, reason);
    if (record.server) {
      for (const socket of [...record.sockets]) socket.destroy();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1000);
        record.server.close(() => { clearTimeout(timer); resolve(); });
      });
    }
    record.status = "stopped";
    this.forwards.delete(record.id);
    this.audit("forward-stop", { scope: record.scope, port: record.listenPort || record.remotePort, targetPort: record.targetPort, message: reason });
    return this.publicForward(record);
  }
  status() {
    return {
      desktop: true, platform: this.platform,
      servers: [...this.servers.values()].map((record) => this.publicServer(record)),
      forwards: [...this.forwards.values()].map((record) => this.publicForward(record)),
      audit: this.auditLog.slice(0, 100),
      security: {
        defaultScope: "localhost", lanPublicRequiresApproval: true, nativeApprovalRequired: true,
        lanPublicRequiresToken: true, lanPublicMaxMinutes: 60,
        rawUnauthenticatedExposure: false
      }
    };
  }
  async killSwitch() {
    this.approvalGeneration += 1;
    const serverIds = [...this.servers.keys()];
    const forwardIds = [...this.forwards.keys()];
    for (const timer of this.healthTimers.values()) clearInterval(timer);
    this.healthTimers.clear();
    const stopping = (async () => {
      await Promise.allSettled(forwardIds.map((id) => this.stopForward(id, "kill switch")));
      await Promise.allSettled(serverIds.map((id) => this.stopDevServer(id)));
    })();
    // Hard settle: each stop is bounded, but killSwitch itself must
    // never hang the quit path. On timeout, force-kill every tree
    // still registered and clear the registries.
    let settled = true;
    let hardTimer = null;
    await Promise.race([
      stopping,
      new Promise((resolve) => { hardTimer = setTimeout(() => { settled = false; resolve(); }, this.killSwitchTimeoutMs); })
    ]);
    clearTimeout(hardTimer);
    if (!settled) {
      for (const record of [...this.servers.values(), ...this.forwards.values()]) {
        if (record.child) this.killChildTree(record.child, true);
        if (record.expiryTimer) clearTimeout(record.expiryTimer);
        // The hard path must close listening servers too: clearing
        // the registries alone left the authenticated gateway
        // accepting connections on 0.0.0.0 with nobody managing it.
        if (record.server) {
          for (const socket of [...(record.sockets || [])]) socket.destroy();
          try { record.server.close(); } catch { /* Already closed. */ }
          if (typeof record.server.closeAllConnections === "function") {
            try { record.server.closeAllConnections(); } catch { /* Gone. */ }
          }
        }
        record.status = "stopped"; record.stoppedAt = Date.now();
      }
      this.servers.clear(); this.forwards.clear();
    }
    for (const socket of [...this.sockets]) socket.destroy();
    this.sockets.clear();
    this.audit("ports-kill-switch", { message: "All managed servers, forwards, tunnels, sockets, and timers stopped" });
    return this.status();
  }
}

module.exports = {
  PortManager, parseSs, parseNetstat, parseLsof, parseWindowsJson,
  parseCommand, validPort, isLoopbackHost, exposureFor, redactLog,
  safeDecodeURIComponent, MAX_GATEWAY_REQUEST_BYTES, MAX_GATEWAY_RESPONSE_BYTES
};
