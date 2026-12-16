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

const MODES = ["plan", "ask", "auto", "full"];
const BROWSER_ACTIONS = ["status", "tabs", "navigate", "back", "forward", "reload", "stop", "inspect", "screenshot", "click", "type", "key", "scroll", "close_tab", "open_external"];
const COMPUTER_ACTIONS = ["status", "capabilities", "screenshot", "windows", "focus_agentforge", "launch_app", "mouse_move", "mouse_click", "mouse_scroll", "key", "type", "clipboard_read", "clipboard_write", "file_list", "file_read", "file_write", "file_open"];
const READ_ONLY = new Set(["status", "tabs", "inspect", "capabilities", "windows", "file_list", "file_read"]);
const AUTO_SAFE = new Set(["status", "tabs", "inspect", "back", "forward", "reload", "stop", "scroll", "capabilities", "windows", "file_list"]);
const SENSITIVE = new Set(["screenshot", "click", "type", "key", "close_tab", "open_external", "launch_app", "mouse_move", "mouse_click", "mouse_scroll", "clipboard_read", "clipboard_write", "file_write", "file_open", "focus_agentforge"]);
const SECRET_RE = /(api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|private[_-]?key|authorization\s*:|bearer\s+[A-Za-z0-9._-]{12,}|sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
const SECRET_PATH_RE = /(^|[\\/])(\.env(\..*)?|\.ssh|\.aws|\.gnupg|id_rsa.*|id_ed25519.*|.*\.pem|.*\.key|credentials.*|.*secret.*)([\\/]|$)/i;
const KEY_ALLOW = new Set(["Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Space", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"]);
const APP_ALLOW = {
  win32: { notepad: "notepad.exe", calculator: "calc.exe", explorer: "explorer.exe", paint: "mspaint.exe" },
  linux: { calculator: "gnome-calculator", files: "xdg-open", text_editor: "gedit", terminal: "x-terminal-emulator" }
};

function cleanText(value, max = 4000) { return String(value ?? "").slice(0, max); }
function redact(value) {
  return cleanText(value, 2000)
    .replace(/(bearer\s+)[A-Za-z0-9._-]+/gi, "$1[redacted]")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,})\b/g, "[redacted]")
    .replace(/((?:api[_-]?key|token|password|secret)\s*[:=]\s*)\S+/gi, "$1[redacted]");
}
function normalizeUrl(value) {
  try {
    const url = new URL(cleanText(value, 4096));
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname)) url.protocol = "https:";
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
  return { effect: "allow", reason: "Ordinary action auto-approved in Full Access mode." };
}
function isInsideRoots(target, roots) {
  const resolved = path.resolve(target);
  return roots.some((root) => {
    const base = path.resolve(root);
    return resolved === base || resolved.startsWith(base + path.sep);
  });
}
function validateScopedPath(raw, roots, { write = false } = {}) {
  const value = cleanText(raw, 1024).trim();
  if (!value || value.includes("\0")) throw new Error("File path is required.");
  if (!roots.length) throw new Error("No file scope is configured. Add an allowed folder in Control first.");
  const resolved = path.resolve(value);
  if (!isInsideRoots(resolved, roots)) throw new Error("Path is outside the allowed control folders.");
  if (SECRET_PATH_RE.test(resolved)) throw new Error("Secret-looking paths are blocked from control.");
  // Resolve symlinks for existing paths / parents so a link cannot escape scope.
  let probe = resolved;
  while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
  const real = fs.realpathSync(probe);
  const suffix = path.relative(probe, resolved);
  const realTarget = suffix ? path.join(real, suffix) : real;
  if (!isInsideRoots(realTarget, roots.map((root) => { try { return fs.realpathSync(root); } catch { return root; } }))) {
    throw new Error("Path resolves outside the allowed control folders.");
  }
  if (write && fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) throw new Error("Writing through a symbolic link is blocked.");
  return resolved;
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
  const session = { enabled: false, killed: false, mode: "ask", roots: [], startedAt: 0, active: false };
  const auditLog = [];
  const buckets = new Map();
  const children = new Set();
  let queue = Promise.resolve();
  let shortcutRegistered = false;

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
    const mode = MODES.includes(options.mode) ? options.mode : session.mode;
    const roots = Array.isArray(options.roots)
      ? options.roots.map((root) => cleanText(root, 1024).trim()).filter(Boolean).slice(0, 10)
      : session.roots;
    for (const root of roots) {
      if (!path.isAbsolute(root) || SECRET_PATH_RE.test(root)) throw new Error(`Invalid control folder: ${redact(root)}`);
    }
    session.mode = mode; session.roots = roots;
    if (options.enabled === true) {
      session.enabled = true; session.killed = false; session.startedAt = now();
      registerShortcut();
    } else if (options.enabled === false) {
      session.enabled = false; unregisterShortcut();
    }
    audit({ scope: "control", action: "configure", effect: "allow", detail: `enabled=${session.enabled} mode=${session.mode} roots=${roots.length}` });
    indicator();
    return status();
  }
  function registerShortcut() {
    if (shortcutRegistered || !deps.globalShortcut) return;
    try {
      shortcutRegistered = deps.globalShortcut.register("Control+Alt+Shift+Escape", () => emergencyStop("global shortcut"));
    } catch { shortcutRegistered = false; }
  }
  function unregisterShortcut() {
    if (!shortcutRegistered || !deps.globalShortcut) return;
    try { deps.globalShortcut.unregister("Control+Alt+Shift+Escape"); } catch { /* Already removed. */ }
    shortcutRegistered = false;
  }
  function emergencyStop(source = "user") {
    session.killed = true; session.enabled = false; session.active = false;
    for (const child of [...children]) { try { child.kill("SIGTERM"); } catch { /* Exited. */ } }
    const timer = setTimeout(() => {
      for (const child of [...children]) { try { child.kill("SIGKILL"); } catch { /* Exited. */ } }
      children.clear();
    }, 800);
    if (timer.unref) timer.unref();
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
  function runHelper(command) {
    if (!command) throw new Error(platform === "linux"
      ? "OS input helper is unavailable for this Linux session. Install xdotool (X11) or wtype/ydotool with permission (Wayland), or use browser control."
      : "OS input is unavailable on this platform/session (lock screen, secure desktop, or elevated window may block it).");
    return new Promise((resolve, reject) => {
      const child = spawnImpl(command.file, command.args, {
        shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
        env: { ...env, ...(command.env || {}) }
      });
      children.add(child); trackChild(child);
      let out = "", err = "", done = false;
      const timer = setTimeout(() => { try { child.kill("SIGTERM"); } catch { /* Exited. */ } finish(new Error("Control helper timed out.")); }, 8000);
      if (timer.unref) timer.unref();
      const finish = (error, value) => {
        if (done) return; done = true; clearTimeout(timer); children.delete(child);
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
        return { title: cleanText(data.title, 300), url: cleanText(data.url, 1000), text: redact(cleanText(data.text, 12000)), links: data.links || [] };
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
        const child = spawnImpl(command, [], { shell: false, detached: false, stdio: "ignore", windowsHide: false });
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
        const stat = fs.statSync(target);
        if (!stat.isFile() || stat.size > 262144) throw new Error("Only text files up to 256 KB can be read.");
        const buffer = fs.readFileSync(target);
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
        const temp = `${target}.agentforge-tmp-${crypto.randomBytes(4).toString("hex")}`;
        fs.writeFileSync(temp, text, { encoding: "utf8", mode: 0o600 });
        fs.renameSync(temp, target);
        return { path: target, bytes: Buffer.byteLength(text) };
      }
      case "file_open": {
        const target = validateScopedPath(args.path, session.roots);
        if (!deps.shell) throw new Error("File opening is unavailable.");
        const error = await deps.shell.openPath(target);
        if (error) throw new Error(error);
        return { opened: target };
      }
      default: throw new Error("Unknown computer control action.");
    }
  }
  async function execute(request = {}) {
    const scope = request.scope === "computer" ? "computer" : "browser";
    const action = cleanText(request.action, 80);
    const allowed = scope === "browser" ? BROWSER_ACTIONS : COMPUTER_ACTIONS;
    if (!allowed.includes(action)) throw new Error("Control action is not in the allowlist.");
    const args = request.args && typeof request.args === "object" && !Array.isArray(request.args) ? request.args : {};
    const info = classify(scope, action, args);
    const decision = policyDecision(session, info, request.approved === true);
    audit({ scope, action, effect: decision.effect, sensitive: info.sensitive, resource: info.resource, detail: decision.reason });
    if (decision.effect !== "allow") {
      const error = new Error(decision.reason);
      error.code = decision.effect === "ask" ? "CONTROL_APPROVAL_REQUIRED" : "CONTROL_DENIED";
      error.decision = decision; error.info = info;
      throw error;
    }
    rateLimit(scope, action);
    const run = async () => {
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
    const pending = queue.then(run, run);
    queue = pending.catch(() => {});
    return pending;
  }
  function dispose() {
    emergencyStop("app quit");
    buckets.clear();
  }
  return { configure, execute, emergencyStop, dispose, status, audit: () => auditLog.slice(), _session: session, _children: children };
}

module.exports = { createControlService, classify, policyDecision, validateScopedPath, helperCommand, normalizeUrl, redact, BROWSER_ACTIONS, COMPUTER_ACTIONS };
