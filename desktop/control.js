"use strict";
/* AgentForge browser + computer control (desktop main process).
   Safety model:
   - Disabled until the user explicitly enables a control session in the UI.
   - Permission modes: plan (read-only status), ask (approve every action),
     auto (safe read/navigation only), full (ordinary actions; sensitive
     actions still require per-action approval).
   - Sensitive: screenshots, clipboard read, typing, computer input, app
     launch/focus, file write/open, downloads/payment/password-like text.
   - No arbitrary JavaScript, shell, or file paths: fixed action allowlist,
     scoped roots, secret-path denial, rate limits, one action at a time,
     emergency stop, redacted audit log, tracked child processes.
   Platform honesty: Electron controls its own browser views everywhere.
   OS mouse/keyboard uses only OS helpers already installed (Windows
   PowerShell SendKeys/mouse_event, Linux xdotool on X11, ydotool/wtype
   where permitted); otherwise the action reports unsupported. Wayland,
   lock screens, UAC/secure desktops, and elevated windows may block input. */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { cleanEnv, hasWindowsAlias } = require("./code-runner");

const MODES = ["plan", "ask", "auto", "full"];
const BROWSER_ACTIONS = ["status", "tabs", "navigate", "back", "forward", "reload", "stop", "inspect", "screenshot", "click", "type", "key", "scroll", "close_tab", "open_external"];
const COMPUTER_ACTIONS = ["status", "capabilities", "screenshot", "windows", "focus_agentforge", "launch_app", "mouse_move", "mouse_click", "mouse_scroll", "key", "type", "clipboard_read", "clipboard_write", "file_list", "file_read", "file_write", "file_open"];
const READ_ONLY = new Set(["status", "tabs", "inspect", "capabilities", "windows", "file_list", "file_read"]);
const AUTO_SAFE = new Set(["status", "tabs", "back", "forward", "reload", "stop", "scroll", "capabilities"]);
const SENSITIVE = new Set(["navigate", "inspect", "screenshot", "click", "type", "key", "close_tab", "open_external", "launch_app", "mouse_move", "mouse_click", "mouse_scroll", "clipboard_read", "clipboard_write", "file_read", "file_write", "file_open", "focus_agentforge", "windows", "file_list"]);
const SECRET_RE = /(api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|\bpwd\s*[:=]|secret|private[_-]?key|authorization\s*:|cookie\s*:|bearer\s+[A-Za-z0-9._-]{8,}|basic\s+[A-Za-z0-9+/=]{8,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|ya29\.[0-9A-Za-z_-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:otp|one[- ]time code|verification code)\s*[:=]?\s*\d{4,8}\b|\b(?:\d[ -]?){13,19}\b)/i;
const SECRET_PATH_RE = /(^|[\\/])(\.env(\..*)?|\.envrc|\.git|\.docker|\.kube|\.ssh|\.aws|\.gnupg|\.npmrc|\.pypirc|\.netrc|\.git-credentials|id_(rsa|ed25519|ecdsa|dsa).*|.*\.pem|.*\.key|.*\.p12|.*\.pfx|.*\.keystore|.*\.jks|credentials.*|.*secret.*)([\\/]|$)/i;
const KEY_ALLOW = new Set(["Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"]);
const APP_ALLOW = {
  win32: { notepad: "notepad.exe", calculator: "calc.exe", explorer: "explorer.exe", paint: "mspaint.exe" },
  linux: { calculator: "gnome-calculator", files: "xdg-open", text_editor: "gedit", terminal: "x-terminal-emulator" }
};

function cleanText(value, max = 4000) { return String(value ?? "").slice(0, max); }
function redact(value) {
  return cleanText(value, 4000)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi, "[redacted-private-key]")
    .replace(/https:\/\/(?:hooks\.slack\.com\/services|discord(?:app)?\.com\/api\/webhooks)\/[^\s"']+/gi, "[redacted-webhook]")
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[redacted]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|ya29\.[0-9A-Za-z_-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g, "[redacted]")
    .replace(/([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth|authorization|code|key|password|passwd|pwd|secret|session|sig|signature|token)=)[^&#\s"']+/gi, "$1[redacted]")
    .replace(/\b(cookie|set-cookie)(\s*:\s*)[^\r\n]+/gi, "$1$2[redacted]")
    .replace(/(["']?[A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|credential|password|passwd|pwd|private[_-]?key|secret|session|token)[A-Za-z0-9_-]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}&]+)/gi, "$1[redacted]");
}
function isLoopbackHostname(host) {
  const value = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (value === "localhost" || value === "::1" || value === "0:0:0:0:0:0:0:1") return true;
  const v4 = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return Boolean(v4) && Number(v4[1]) === 127 &&
    v4.slice(1).every((octet) => String(Number(octet)) === octet && Number(octet) <= 255);
}
function isPrivateHostname(host) {
  // WHATWG URL parsing already normalizes 2130706433 / 0x7f000001 /
  // 0177.0.0.1 to dotted IPv4, so range checks see the real target.
  const value = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isLoopbackHostname(value)) return false; // loopback handled separately
  if (value === "0.0.0.0" || value === "::" || value.endsWith(".local") ||
      value.endsWith(".internal") || value.endsWith(".lan") || value.endsWith(".home")) return true;
  const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const mappedHex = value.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  const v4Text = mapped ? mapped[1]
    : mappedHex ? [parseInt(mappedHex[1], 16) >> 8, parseInt(mappedHex[1], 16) & 255,
        parseInt(mappedHex[2], 16) >> 8, parseInt(mappedHex[2], 16) & 255].join(".")
    : value;
  const v4 = v4Text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (value.includes(":")) {
    // IPv6 unique-local fc00::/7 and link-local fe80::/10.
    const first = parseInt(value.split(":")[0] || "0", 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return false;
}
function normalizeUrl(value) {
  try {
    const url = new URL(cleanText(value, 4096));
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    // SSRF guard: LAN/link-local/metadata targets are refused even
    // over https. Loopback stays available for local dev servers;
    // agent navigation there still needs sensitive-action approval.
    if (isPrivateHostname(url.hostname)) return "";
    if (url.protocol === "http:" && !isLoopbackHostname(url.hostname)) url.protocol = "https:";
    return url.toString();
  } catch { return ""; }
}
function finite(value, min, max, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function classify(scope, action, args = {}) {
  const sensitive = SENSITIVE.has(action) ||
    (action === "type" && SECRET_RE.test(cleanText(args.text, 4000))) ||
    (action === "navigate" && /checkout|payment|login|signin|password|bank/i.test(cleanText(args.url, 500)));
  return {
    scope, action, sensitive,
    readOnly: READ_ONLY.has(action),
    autoSafe: AUTO_SAFE.has(action) && !sensitive,
    resource: redact(args.url || args.path || args.app || args.tabId || action).slice(0, 300)
  };
}
function policyDecision(session, info, approved) {
  if (!session || !MODES.includes(session.mode)) return { effect: "deny", reason: "Control mode is invalid; action denied (fail-closed)." };
  if (!session.enabled) return { effect: "deny", reason: "Control session is disabled. Enable it in Control first." };
  if (session.killed) return { effect: "deny", reason: "Emergency stop is active. Re-enable control to continue." };
  if (session.mode === "plan") {
    return ["status", "capabilities", "tabs"].includes(info.action)
      ? { effect: "allow", reason: "Plan mode allows status inspection only." }
      : { effect: "deny", reason: "Plan mode is read-only; control actions are disabled." };
  }
  if (approved) return { effect: "allow", reason: "Approved for this action." };
  if (info.sensitive) return { effect: "ask", reason: "Sensitive action requires per-action approval." };
  if (session.mode === "ask") return { effect: "ask", reason: "Ask mode requires approval for every control action." };
  if (session.mode === "auto") {
    return info.autoSafe
      ? { effect: "allow", reason: "Safe read/navigation action auto-approved in Auto / Safe mode." }
      : { effect: "ask", reason: "Auto / Safe mode asks before changing actions." };
  }
  if (session.mode === "full") return { effect: "allow", reason: "Ordinary action auto-approved in Full Access mode." };
  return { effect: "deny", reason: "Control mode is invalid; action denied (fail-closed)." };
}
function isInsideRoots(target, roots) {
  const resolved = path.resolve(target);
  return roots.some((root) => {
    const base = path.resolve(root);
    if (process.platform === "win32") {
      const lowerTarget = resolved.toLowerCase();
      const lowerBase = base.toLowerCase();
      return lowerTarget === lowerBase ||
        lowerTarget.startsWith(lowerBase.endsWith("\\") ? lowerBase : `${lowerBase}\\`);
    }
    return resolved === base ||
      resolved.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  });
}
function validateScopedPath(raw, roots, { write = false } = {}) {
  const value = cleanText(raw, 1024).trim();
  if (!value || value.includes("\0")) throw new Error("File path is required.");
  if (!roots || !roots.length) throw new Error("No file scope is configured. Add an allowed folder in Control first.");
  // Windows aliases must not name a different file than the one
  // validated: ADS streams (file.txt:hidden), device names, trailing
  // dot/space, \\?\ extended paths, and UNC shares.
  if (hasWindowsAlias(value) || /^\\\\/.test(value)) {
    throw new Error("Path uses a blocked Windows alias form (ADS/UNC/device/trailing dot).");
  }
  for (const root of roots) {
    if (hasWindowsAlias(String(root)) || /^\\\\/.test(String(root))) {
      throw new Error("Allowed control folder uses a blocked Windows alias form.");
    }
  }
  const resolved = path.resolve(value);
  if (!isInsideRoots(resolved, roots)) throw new Error("Path is outside the allowed control folders.");
  if (SECRET_PATH_RE.test(resolved)) throw new Error("Secret-looking paths are blocked from control.");
  // Resolve symlinks for existing paths / parents so a link cannot escape scope.
  let probe = resolved;
  while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
  const real = fs.realpathSync(probe);
  const suffix = path.relative(probe, resolved);
  // Suffix segments are re-checked: a not-yet-existing tail cannot
  // contain a symlink today, but ADS/secret segments still apply.
  if (suffix && (hasWindowsAlias(suffix) || SECRET_PATH_RE.test(suffix))) {
    throw new Error("Path uses a blocked segment form.");
  }
  const realTarget = suffix ? path.join(real, suffix) : real;
  const realRoots = roots.map((root) => { try { return fs.realpathSync(root); } catch { return root; } });
  if (!isInsideRoots(realTarget, realRoots)) {
    throw new Error("Path resolves outside the allowed control folders.");
  }
  if (SECRET_PATH_RE.test(realTarget)) throw new Error("Secret-looking paths are blocked from control.");
  if (write && fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) throw new Error("Writing through a symbolic link is blocked.");
  // Callers operate on the real target, not the renderer spelling,
  // so a swapped symlink component cannot redirect the operation.
  return realTarget;
}
function helperCommand(platform, env, action, args = {}) {
  const x = Math.round(finite(args.x, 0, 20000)), y = Math.round(finite(args.y, 0, 20000));
  if (platform === "win32") {
    const sendKeys = { Enter: "{ENTER}", Escape: "{ESC}", Tab: "{TAB}", Backspace: "{BACKSPACE}", Delete: "{DELETE}", ArrowUp: "{UP}", ArrowDown: "{DOWN}", ArrowLeft: "{LEFT}", ArrowRight: "{RIGHT}", Home: "{HOME}", End: "{END}", PageUp: "{PGUP}", PageDown: "{PGDN}", Space: " " };
    let script = "";
    if (action === "mouse_move" || action === "mouse_click") {
      script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x},${y});`;
      if (action === "mouse_click") script += `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,System.IntPtr e);' -Name M -Namespace AF; [AF.M]::mouse_event(2,0,0,0,[System.IntPtr]::Zero); [AF.M]::mouse_event(4,0,0,0,[System.IntPtr]::Zero);`;
    } else if (action === "mouse_scroll") {
      const delta = Math.round(finite(args.deltaY, -1200, 1200)) * -1;
      script = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,int d,System.IntPtr e);' -Name M -Namespace AF; [AF.M]::mouse_event(2048,0,0,${delta},[System.IntPtr]::Zero);`;
    } else if (action === "key") {
      const key = sendKeys[args.key] || (/^F([1-9]|1[0-2])$/.test(args.key || "") ? `{${args.key}}` : "");
      if (!key) return null;
      script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${key}');`;
    } else if (action === "type") {
      // Text travels via environment, never interpolated into the script.
      script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait($env:AGENTFORGE_CONTROL_TEXT);`;
    } else return null;
    return { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Command", script],
      env: action === "type" ? { AGENTFORGE_CONTROL_TEXT: cleanText(args.text, 2000).replace(/([+^%~(){}[\]])/g, "{$1}") } : {} };
  }
  if (platform === "linux") {
    const wayland = Boolean(env.WAYLAND_DISPLAY);
    if (!wayland && env.DISPLAY) {
      if (action === "mouse_move") return { file: "xdotool", args: ["mousemove", String(x), String(y)] };
      if (action === "mouse_click") return { file: "xdotool", args: ["mousemove", String(x), String(y), "click", String(args.button === "right" ? 3 : 1)] };
      if (action === "mouse_scroll") return { file: "xdotool", args: ["click", "--repeat", String(Math.min(20, Math.max(1, Math.round(Math.abs(finite(args.deltaY, -1200, 1200)) / 120)))), finite(args.deltaY, -1200, 1200) > 0 ? "5" : "4"] };
      if (action === "key" && KEY_ALLOW.has(args.key)) return { file: "xdotool", args: ["key", args.key === "Space" ? "space" : args.key] };
      if (action === "type") return { file: "xdotool", args: ["type", "--delay", "1", "--", cleanText(args.text, 2000)] };
    }
    if (wayland) {
      if (action === "type") return { file: "wtype", args: ["--", cleanText(args.text, 2000)] };
      if (action === "key" && KEY_ALLOW.has(args.key)) return { file: "wtype", args: ["-k", args.key] };
      if (action === "mouse_move") return { file: "ydotool", args: ["mousemove", "--absolute", "-x", String(x), "-y", String(y)] };
      if (action === "mouse_click") return { file: "ydotool", args: ["click", args.button === "right" ? "0xC1" : "0xC0"] };
      if (action === "mouse_scroll") return { file: "ydotool", args: ["mousemove", "--wheel", "-y", String(Math.round(finite(args.deltaY, -1200, 1200) / 120)) ] };
    }
  }
  return null;
}

function createControlService(deps = {}) {
  const platform = deps.platform || process.platform;
  const env = deps.env || process.env;
  const now = deps.now || Date.now;
  const emit = deps.emit || (() => {});
  const trackChild = deps.trackChild || ((child) => child);
  const spawnImpl = deps.spawn || require("node:child_process").spawn;
  const session = { enabled: false, killed: false, mode: "ask", roots: [], startedAt: 0, active: false, generation: 0 };
  const auditLog = [];
  const buckets = new Map();
  const children = new Set();
  let queue = Promise.resolve();
  let queueDepth = 0;
  const QUEUE_CAP = 100;
  let shortcutRegistered = false;
  const pendingApprovals = new Set();

  function audit(entry) {
    const record = { id: crypto.randomUUID(), at: now(), ...entry, resource: redact(entry.resource || ""), detail: redact(entry.detail || "") };
    auditLog.push(record);
    if (auditLog.length > 500) auditLog.splice(0, auditLog.length - 500);
    emit({ type: "audit", record });
    return record;
  }
  function status() {
    return {
      enabled: session.enabled, killed: session.killed, mode: session.mode,
      roots: session.roots.slice(), active: session.active, platform,
      sessionType: platform === "linux" ? (env.WAYLAND_DISPLAY ? "wayland" : env.DISPLAY ? "x11" : "unknown") : platform,
      auditCount: auditLog.length
    };
  }
  function indicator() { emit({ type: "indicator", status: status() }); if (deps.onIndicator) deps.onIndicator(status()); }
  function configure(options = {}) {
    if (options.mode !== undefined && !MODES.includes(options.mode)) throw new Error("Invalid control mode.");
    if (options.enabled !== undefined && typeof options.enabled !== "boolean") throw new Error("Invalid control enabled state.");
    const previous = { ...session, roots: session.roots.slice() };
    const mode = options.mode === undefined ? session.mode : options.mode;
    const roots = Array.isArray(options.roots)
      ? options.roots.map((root) => cleanText(root, 1024).trim()).filter(Boolean).slice(0, 10)
      : session.roots;
    for (const root of roots) {
      if (!path.isAbsolute(root) || SECRET_PATH_RE.test(root) ||
          hasWindowsAlias(root) || /^\\\\/.test(root)) {
        throw new Error(`Invalid control folder: ${redact(root)}`);
      }
    }
    session.generation++;
    session.mode = mode; session.roots = roots;
    // Downgrading to plan (read-only) also stops in-flight helpers.
    if (mode === "plan" && previous.mode !== "plan") killChildren();
    try {
      if (options.enabled === true) {
        session.enabled = true; session.killed = false; session.startedAt = now();
        if (!registerShortcut()) throw new Error("Emergency-stop shortcut could not be registered; control remains disabled.");
      } else if (options.enabled === false) {
        session.enabled = false; session.active = false; unregisterShortcut();
        // Disabling must stop in-flight OS-input helpers too, not
        // only queued actions (generation bump above): a helper
        // already typing/clicking otherwise runs to completion.
        killChildren();
      }
      indicator();
    } catch (error) {
      session.enabled = false; session.killed = previous.killed; session.active = false;
      unregisterShortcut();
      try { indicator(); } catch { /* Keep disabled even if indicator cleanup fails. */ }
      throw error;
    }
    audit({ scope: "control", action: "configure", effect: "allow", detail: `enabled=${session.enabled} mode=${session.mode} roots=${roots.length}` });
    return status();
  }
  function registerShortcut() {
    if (shortcutRegistered || !deps.globalShortcut) return true;
    try {
      shortcutRegistered = deps.globalShortcut.register("Control+Alt+Shift+Escape", () => emergencyStop("global shortcut")) === true;
    } catch { shortcutRegistered = false; }
    return shortcutRegistered;
  }
  function unregisterShortcut() {
    if (!shortcutRegistered || !deps.globalShortcut) return;
    try { deps.globalShortcut.unregister("Control+Alt+Shift+Escape"); } catch { /* Already removed. */ }
    shortcutRegistered = false;
  }
  /* Tree kill: child.kill() alone orphans grandchildren, and gating
     escalation on child.killed (set by the first kill()) makes
     SIGKILL dead code. POSIX children are spawned detached so they
     lead a process group we can signal with the negative PID;
     Windows has no groups, so taskkill /T [/F] walks the tree
     (unit-tested only; no real Windows host was available). Even an
     exited parent is signalled: its group/tree may still hold
     grandchildren. */
  function killChildTree(child, force = false) {
    if (!child) return;
    try {
      if (platform === "win32" && child.pid) {
        let killer;
        try {
          killer = spawnImpl("taskkill.exe",
            ["/PID", String(child.pid), "/T", ...(force ? ["/F"] : [])],
            { shell: false, windowsHide: true, stdio: "ignore" });
        } catch {
          killer = null;
        }
        if (killer) killer.once("error", () => { try { child.kill(force ? "SIGKILL" : "SIGTERM"); } catch { /* Exited. */ } });
        else { try { child.kill(force ? "SIGKILL" : "SIGTERM"); } catch { /* Exited. */ } }
      } else if (child.pid) {
        try { process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM"); }
        catch { child.kill(force ? "SIGKILL" : "SIGTERM"); }
      } else if (typeof child.kill === "function") {
        child.kill(force ? "SIGKILL" : "SIGTERM");
      }
    } catch { /* Exited. */ }
  }
  function killChildren() {
    // Snapshot: children added after this stop must not be killed by
    // its escalation timer, and only the snapshot is removed.
    const targets = [...children];
    for (const child of targets) killChildTree(child, false);
    // No unref(): the SIGKILL escalation must fire even if nothing
    // else keeps the event loop alive.
    setTimeout(() => {
      for (const child of targets) { killChildTree(child, true); children.delete(child); }
    }, 800);
  }
  function emergencyStop(source = "user") {
    session.generation++; session.killed = true; session.enabled = false; session.active = false;
    killChildren();
    unregisterShortcut();
    audit({ scope: "control", action: "emergency_stop", effect: "deny", detail: source });
    indicator();
    return status();
  }
  function rateLimit(scope, action) {
    const key = `${scope}:${action}`;
    const limit = action === "screenshot" ? 6 : action === "type" ? 20 : 60;
    const stamps = (buckets.get(key) || []).filter((at) => now() - at < 60000);
    if (stamps.length >= limit) throw new Error(`Rate limit reached for ${scope} ${action}. Wait a minute.`);
    stamps.push(now()); buckets.set(key, stamps);
  }
  function approvalRateLimit(scope, action) {
    const key = `approval:${scope}:${action}`;
    const stamps = (buckets.get(key) || []).filter((at) => now() - at < 60000);
    if (stamps.length >= 12) throw new Error(`Approval rate limit reached for ${scope} ${action}. Wait a minute.`);
    stamps.push(now()); buckets.set(key, stamps);
  }
  function runHelper(command) {
    if (!command) throw new Error(platform === "linux"
      ? "OS input helper is unavailable for this Linux session. Install xdotool (X11) or wtype/ydotool with permission (Wayland), or use browser control."
      : "OS input is unavailable on this platform/session (lock screen, secure desktop, or elevated window may block it).");
    return new Promise((resolve, reject) => {
      const child = spawnImpl(command.file, command.args, {
        shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
        // POSIX: own process group, or the negative-PID tree kill
        // below cannot reach grandchildren.
        detached: platform !== "win32",
        env: { ...cleanEnv(env), ...(command.env || {}) }
      });
      children.add(child); trackChild(child);
      let out = "", err = "", done = false;
      const killTree = (force) => killChildTree(child, force);
      // Safety timer is not unref'd: it must fire even if nothing else
      // keeps the loop alive, and it escalates to a forced tree kill.
      const timer = setTimeout(() => {
        killTree(false);
        setTimeout(() => killTree(true), 1000);
        finish(new Error("Control helper timed out."));
      }, 8000);
      const finish = (error, value) => {
        if (done) return; done = true; clearTimeout(timer); children.delete(child);
        // Helper exited (or timed out): reap any grandchild it left
        // in its group/tree, escalating to a forced kill. On the
        // timeout path killTree already ran; repeating is harmless.
        killTree(false);
        setTimeout(() => killTree(true), 1000);
        // A grandchild inheriting the pipes must not keep this promise
        // (or the process) hanging after the helper itself exited.
        try { child.stdout?.destroy(); child.stderr?.destroy(); } catch { /* Closed. */ }
        if (error) reject(error); else resolve(value);
      };
      if (child.stdout) child.stdout.on("data", (chunk) => { out = (out + chunk).slice(0, 4000); });
      if (child.stderr) child.stderr.on("data", (chunk) => { err = (err + chunk).slice(0, 4000); });
      child.once("error", (error) => finish(new Error(`Control helper unavailable: ${error.code || error.message}`)));
      child.once("exit", (code) => code === 0 ? finish(null, out.trim()) : finish(new Error(`Control helper failed (${code}). ${redact(err).slice(0, 300)}`)));
    });
  }
  function browserView(tabId) {
    if (!deps.getBrowserView) throw new Error("Desktop browser is unavailable.");
    return deps.getBrowserView(cleanText(tabId, 80) || "control");
  }
  async function browserAction(action, args) {
    if (action === "status") return { ...status(), browserTabs: deps.listBrowserTabs ? deps.listBrowserTabs() : [] };
    if (action === "tabs") return { tabs: deps.listBrowserTabs ? deps.listBrowserTabs() : [] };
    const view = browserView(args.tabId);
    const wc = view.webContents;
    switch (action) {
      case "navigate": {
        const url = normalizeUrl(args.url);
        if (!url) throw new Error("Only http and https pages can open.");
        if (deps.openBrowserTab) await deps.openBrowserTab(cleanText(args.tabId, 80) || "control", url);
        else await wc.loadURL(url);
        return { url: wc.getURL(), title: wc.getTitle() };
      }
      case "back": wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack(); return { url: wc.getURL() };
      case "forward": wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward(); return { url: wc.getURL() };
      case "reload": wc.reload(); return { url: wc.getURL() };
      case "stop": wc.stop(); return { url: wc.getURL() };
      case "inspect": {
        const data = await wc.executeJavaScript(`(() => ({ title: document.title, url: location.href,
          text: (document.body ? document.body.innerText : "").slice(0, 12000),
          links: [...document.links].slice(0, 80).map(a => ({ text: (a.innerText || "").slice(0, 120), href: a.href })) }))()`, true);
        return { title: redact(cleanText(data.title, 300)), url: redact(cleanText(data.url, 1000)), text: redact(cleanText(data.text, 12000)), links: (data.links || []).slice(0, 80).map((link) => ({ text: redact(cleanText(link.text, 120)), href: redact(cleanText(link.href, 1000)) })) };
      }
      case "screenshot": {
        const image = await wc.capturePage();
        const size = image.getSize();
        const scaled = size.width > 1280 ? image.resize({ width: 1280 }) : image;
        const jpeg = scaled.toJPEG(72);
        if (jpeg.length > 1500000) throw new Error("Screenshot is too large to return safely.");
        return { width: size.width, height: size.height, mime: "image/jpeg", bytes: jpeg.length,
          sha256: crypto.createHash("sha256").update(jpeg).digest("hex"),
          dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` };
      }
      case "click": {
        const x = finite(args.x, 0, 20000), y = finite(args.y, 0, 20000);
        wc.sendInputEvent({ type: "mouseMove", x, y });
        wc.sendInputEvent({ type: "mouseDown", x, y, button: args.button === "right" ? "right" : "left", clickCount: args.double ? 2 : 1 });
        wc.sendInputEvent({ type: "mouseUp", x, y, button: args.button === "right" ? "right" : "left", clickCount: args.double ? 2 : 1 });
        return { clicked: { x, y } };
      }
      case "type": {
        const text = cleanText(args.text, 4000);
        if (SECRET_RE.test(text)) throw new Error("Secret-like text is blocked from automated typing.");
        await wc.insertText(text);
        return { typed: text.length };
      }
      case "key": {
        if (!KEY_ALLOW.has(args.key)) throw new Error("Key is not in the control allowlist.");
        wc.sendInputEvent({ type: "keyDown", keyCode: args.key });
        wc.sendInputEvent({ type: "keyUp", keyCode: args.key });
        return { key: args.key };
      }
      case "scroll": {
        const x = finite(args.x, 0, 20000, 400), y = finite(args.y, 0, 20000, 300);
        wc.sendInputEvent({ type: "mouseWheel", x, y, deltaX: finite(args.deltaX, -2000, 2000), deltaY: finite(args.deltaY, -2000, 2000), canScroll: true });
        return { scrolled: true };
      }
      case "close_tab":
        if (deps.destroyBrowserView) deps.destroyBrowserView(cleanText(args.tabId, 80));
        return { closed: true };
      case "open_external": {
        const url = normalizeUrl(args.url || wc.getURL());
        if (!url || !deps.shell) throw new Error("Only http and https pages can open externally.");
        await deps.shell.openExternal(url);
        return { opened: url };
      }
      default: throw new Error("Unknown browser control action.");
    }
  }
  async function computerAction(action, args) {
    switch (action) {
      case "status": return status();
      case "capabilities": return {
        platform, sessionType: status().sessionType,
        browserControl: Boolean(deps.getBrowserView),
        computerScreenshot: Boolean(deps.desktopCapturer),
        clipboard: Boolean(deps.clipboard),
        osInput: platform === "win32" ? "PowerShell SendKeys/mouse_event helper; secure desktop and elevated windows may block input"
          : platform === "linux" ? (env.WAYLAND_DISPLAY ? "Wayland: wtype/ydotool if installed and permitted; compositor may block" : "X11: xdotool if installed")
          : "unsupported",
        windowFocus: "AgentForge window only; external window focus is not exposed by Electron",
        launchApp: Object.keys(APP_ALLOW[platform] || {}),
        fileScope: session.roots.length ? `${session.roots.length} allowed folder(s)` : "not configured"
      };
      case "screenshot": {
        if (!deps.desktopCapturer) throw new Error("Desktop capture is unavailable.");
        const sources = await deps.desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1280, height: 720 }, fetchWindowIcons: false });
        const source = sources[Number(args.displayIndex) || 0] || sources[0];
        if (!source || source.thumbnail.isEmpty()) throw new Error("No screen capture source is available (portal consent may be required).");
        const jpeg = source.thumbnail.toJPEG(72);
        if (jpeg.length > 1500000) throw new Error("Screenshot is too large to return safely.");
        return { name: cleanText(source.name, 200), mime: "image/jpeg", bytes: jpeg.length,
          sha256: crypto.createHash("sha256").update(jpeg).digest("hex"),
          dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` };
      }
      case "windows": {
        if (!deps.desktopCapturer) return { windows: [] };
        const sources = await deps.desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 1, height: 1 }, fetchWindowIcons: false });
        return { windows: sources.slice(0, 100).map((source) => ({ id: source.id, title: redact(cleanText(source.name, 300)) })) };
      }
      case "focus_agentforge":
        if (!deps.focusMainWindow) throw new Error("AgentForge window is unavailable.");
        deps.focusMainWindow(); return { focused: "AgentForge" };
      case "launch_app": {
        const name = cleanText(args.app, 80).toLowerCase();
        const command = (APP_ALLOW[platform] || {})[name];
        if (!command) throw new Error(`App is not in the launch allowlist: ${Object.keys(APP_ALLOW[platform] || {}).join(", ") || "none"}`);
        const child = spawnImpl(command, [], { shell: false, detached: platform !== "win32", stdio: "ignore", windowsHide: false, env: cleanEnv(env) });
        children.add(child); trackChild(child);
        child.once("exit", () => children.delete(child));
        child.once("error", () => children.delete(child));
        return { launched: name };
      }
      case "mouse_move": case "mouse_click": case "mouse_scroll": case "key": case "type": {
        if (action === "type" && SECRET_RE.test(cleanText(args.text, 4000))) throw new Error("Secret-like text is blocked from automated typing.");
        if (action === "key" && !KEY_ALLOW.has(args.key)) throw new Error("Key is not in the control allowlist.");
        await runHelper(helperCommand(platform, env, action, args));
        return { done: action };
      }
      case "clipboard_read": {
        if (!deps.clipboard) throw new Error("Clipboard is unavailable.");
        const text = cleanText(deps.clipboard.readText(), 20000);
        if (SECRET_RE.test(text)) throw new Error("Clipboard contains secret-like text; read blocked.");
        return { text };
      }
      case "clipboard_write": {
        if (!deps.clipboard) throw new Error("Clipboard is unavailable.");
        const text = cleanText(args.text, 20000);
        if (SECRET_RE.test(text)) throw new Error("Secret-like text is blocked from clipboard write.");
        deps.clipboard.writeText(text);
        return { written: text.length };
      }
      case "file_list": {
        const target = validateScopedPath(args.path, session.roots);
        const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 500)
          .filter((entry) => !SECRET_PATH_RE.test(entry.name))
          .map((entry) => ({ name: entry.name, type: entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "symlink" : "file" }));
        return { path: target, entries };
      }
      case "file_read": {
        const target = validateScopedPath(args.path, session.roots);
        // Open once and read from the descriptor (O_NOFOLLOW where
        // available) so a path swap after validation cannot redirect
        // the read; size/type come from fstat on the same inode.
        const nofollow = fs.constants.O_NOFOLLOW || 0;
        const fd = fs.openSync(target, fs.constants.O_RDONLY | nofollow);
        let buffer;
        try {
          const stat = fs.fstatSync(fd);
          if (!stat.isFile() || stat.size > 262144) throw new Error("Only text files up to 256 KB can be read.");
          buffer = Buffer.alloc(stat.size);
          let offset = 0;
          while (offset < stat.size) {
            const read = fs.readSync(fd, buffer, offset, stat.size - offset, offset);
            if (!read) break;
            offset += read;
          }
          buffer = buffer.subarray(0, offset);
        } finally { fs.closeSync(fd); }
        if (buffer.includes(0)) throw new Error("Binary files cannot be read through control.");
        const text = buffer.toString("utf8");
        if (SECRET_RE.test(text)) throw new Error("File contains secret-like text; read blocked.");
        return { path: target, text: cleanText(text, 120000) };
      }
      case "file_write": {
        const target = validateScopedPath(args.path, session.roots, { write: true });
        const text = cleanText(args.text, 262144);
        if (SECRET_RE.test(text)) throw new Error("Secret-like text is blocked from file write.");
        fs.mkdirSync(path.dirname(target), { recursive: true });
        // Re-validate after mkdir: the parent chain that exists now
        // is the one the rename will land in (TOCTOU narrowing), and
        // the temp file is created O_EXCL so it cannot be pre-planted
        // as a symlink.
        const checked = validateScopedPath(target, session.roots, { write: true });
        const temp = `${checked}.agentforge-tmp-${crypto.randomBytes(6).toString("hex")}`;
        const fd = fs.openSync(temp, "wx", 0o600);
        try { fs.writeFileSync(fd, text, "utf8"); } finally { fs.closeSync(fd); }
        try {
          fs.renameSync(temp, checked);
        } catch (error) {
          try { fs.unlinkSync(temp); } catch { /* Already gone. */ }
          throw error;
        }
        // Post-rename verification: if the landed path now resolves
        // outside scope (parent swapped mid-write), remove it.
        let landed = "";
        try { landed = fs.realpathSync(checked); } catch { /* Checked below. */ }
        if (!landed || !isInsideRoots(landed, session.roots.map((root) => {
          try { return fs.realpathSync(root); } catch { return root; }
        }))) {
          try { fs.unlinkSync(checked); } catch { /* Best effort. */ }
          throw new Error("File write landed outside the allowed control folders and was removed.");
        }
        return { path: checked, bytes: Buffer.byteLength(text) };
      }
      case "file_open": {
        const target = validateScopedPath(args.path, session.roots);
        // Opening an executable/script/shortcut is launching code,
        // not viewing a document.
        if (/\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|wsc|sct|hta|msi|msp|scr|lnk|url|sh|bash|zsh|appimage|desktop|jar|dll|so|dylib|cpl|msc|reg|inf|scf|gadget|application|xbap|msh|msh1|py|pyw|rb|pl|php|ins|isp|run)$/i.test(target)) {
          throw new Error("Executable/script files cannot be opened through control.");
        }
        if (!deps.shell) throw new Error("File opening is unavailable.");
        const error = await deps.shell.openPath(target);
        if (error) throw new Error(error);
        return { opened: target };
      }
      default: throw new Error("Unknown computer control action.");
    }
  }
  async function execute(request = {}) {
    if (!["browser", "computer"].includes(request.scope)) throw new Error("Control scope is invalid.");
    const scope = request.scope;
    const action = cleanText(request.action, 80);
    const allowed = scope === "browser" ? BROWSER_ACTIONS : COMPUTER_ACTIONS;
    if (!allowed.includes(action)) throw new Error("Control action is not in the allowlist.");
    const args = request.args && typeof request.args === "object" && !Array.isArray(request.args) ? request.args : {};
    const info = classify(scope, action, args);
    const generation = session.generation;
    // Renderer-supplied approval flags are never trusted. Sensitive/Ask
    // actions require the main-process native confirmation callback.
    let decision = policyDecision(session, info, false);
    audit({ scope, action, effect: decision.effect, sensitive: info.sensitive, resource: info.resource, detail: decision.reason });
    if (decision.effect === "ask") {
      approvalRateLimit(scope, action);
      if (typeof deps.confirmAction !== "function") {
        const error = new Error("Native control approval is unavailable; action denied (fail-closed).");
        error.code = "CONTROL_APPROVAL_REQUIRED"; error.decision = decision; error.info = info;
        throw error;
      }
      const approvalKey = `${scope}:${action}:${JSON.stringify(args)}`;
      if (pendingApprovals.has(approvalKey)) {
        const error = new Error("An identical control approval is already pending.");
        error.code = "CONTROL_DENIED";
        throw error;
      }
      pendingApprovals.add(approvalKey);
      let confirmed = false;
      try {
        confirmed = await deps.confirmAction({
          scope, action, args, info, reason: decision.reason,
          nonce: crypto.randomUUID()
        }) === true;
      } catch { confirmed = false; } finally { pendingApprovals.delete(approvalKey); }
      if (!confirmed || generation !== session.generation) {
        const error = new Error(generation !== session.generation
          ? "Control session changed during approval; action denied."
          : "Control action denied by user.");
        error.code = "CONTROL_DENIED";
        throw error;
      }
      decision = policyDecision(session, info, true);
      audit({ scope, action, effect: "approved", sensitive: info.sensitive, resource: info.resource, detail: "Approved once in native main-process dialog." });
    }
    if (decision.effect !== "allow") {
      const error = new Error(decision.reason);
      error.code = "CONTROL_DENIED";
      error.decision = decision; error.info = info;
      throw error;
    }
    rateLimit(scope, action);
    const approved = decision.reason === "Approved for this action.";
    const run = async () => {
      if (generation !== session.generation) {
        const error = new Error("Control session changed while the action was queued; action denied.");
        error.code = "CONTROL_DENIED";
        throw error;
      }
      const recheck = policyDecision(session, info, approved);
      if (recheck.effect !== "allow") {
        const error = new Error(recheck.reason);
        error.code = "CONTROL_DENIED";
        throw error;
      }
      session.active = true; indicator();
      try {
        const result = scope === "browser" ? await browserAction(action, args) : await computerAction(action, args);
        audit({ scope, action, effect: "completed", sensitive: info.sensitive, resource: info.resource, detail: "ok" });
        return { ok: true, scope, action, result };
      } catch (error) {
        audit({ scope, action, effect: "failed", sensitive: info.sensitive, resource: info.resource, detail: error.message });
        throw error;
      } finally { session.active = false; indicator(); }
    };
    if (queueDepth >= QUEUE_CAP) {
      const error = new Error("Control action queue is full; action denied.");
      error.code = "CONTROL_DENIED";
      throw error;
    }
    queueDepth++;
    const pending = queue.then(run, run);
    queue = pending.catch(() => {}).finally(() => { queueDepth--; });
    return pending;
  }
  function dispose() {
    emergencyStop("app quit");
    buckets.clear();
  }
  return { configure, execute, emergencyStop, dispose, status, audit: () => auditLog.slice(), _session: session, _children: children };
}

module.exports = { createControlService, classify, policyDecision, validateScopedPath, helperCommand, normalizeUrl, isPrivateHostname, isLoopbackHostname, redact, BROWSER_ACTIONS, COMPUTER_ACTIONS };
