import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createControlService, classify, policyDecision, validateScopedPath, helperCommand } = require("../desktop/control.js");
const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");
function testTempDir(prefix) {
  // Prefer a workspace-local temp dir: sandboxes may have a tiny/full /tmp.
  const base = path.join(process.cwd(), ".test-tmp");
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}


function mockService(extra = {}) {
  const events = [];
  const approval = { value: true };
  const input = [];
  const view = { webContents: {
    getURL: () => "https://example.com/", getTitle: () => "Example",
    loadURL: async (url) => { view.url = url; },
    navigationHistory: { goBack() {}, goForward() {} },
    reload() {}, stop() {},
    executeJavaScript: async () => ({ title: "Example", url: "https://example.com/", text: "Hello token=supersecretvalue", links: [] }),
    capturePage: async () => ({ getSize: () => ({ width: 800, height: 600 }), resize() { return this; }, toJPEG: () => Buffer.from("jpeg") }),
    sendInputEvent: (event) => input.push(event),
    insertText: async (text) => input.push({ type: "insert", text })
  }};
  const service = createControlService({
    platform: "linux", env: { DISPLAY: ":0" },
    emit: (event) => events.push(event),
    getBrowserView: () => view,
    listBrowserTabs: () => [{ tabId: "control", url: "https://example.com/", title: "Example" }],
    destroyBrowserView: () => {},
    clipboard: { value: "hello", readText() { return this.value; }, writeText(text) { this.value = text; } },
    desktopCapturer: { getSources: async ({ types }) => types[0] === "screen"
      ? [{ name: "Screen", thumbnail: { isEmpty: () => false, toJPEG: () => Buffer.from("screen") } }]
      : [{ id: "w1", name: "Editor" }] },
    shell: { openExternal: async () => {}, openPath: async () => "" },
    focusMainWindow: () => {},
    confirmAction: async () => approval.value,
    spawn: () => { throw new Error("spawn should be mocked per test"); },
    ...extra
  });
  return { service, events, input, view, approval };
}

test("policy modes: plan read-only, ask all, auto safe, full sensitive asks", () => {
  const session = { enabled: true, killed: false, mode: "plan" };
  assert.equal(policyDecision(session, classify("browser", "tabs"), false).effect, "allow");
  assert.equal(policyDecision(session, classify("browser", "navigate", { url: "https://example.com" }), true).effect, "deny");
  session.mode = "ask";
  assert.equal(policyDecision(session, classify("browser", "inspect"), false).effect, "ask");
  session.mode = "auto";
  assert.equal(policyDecision(session, classify("browser", "inspect"), false).effect, "ask");
  assert.equal(policyDecision(session, classify("browser", "navigate", { url: "https://example.com" }), false).effect, "ask");
  session.mode = "full";
  assert.equal(policyDecision(session, classify("browser", "navigate", { url: "https://example.com" }), false).effect, "ask");
  assert.equal(policyDecision(session, classify("browser", "inspect"), false).effect, "ask");
  assert.equal(policyDecision({ enabled: true, killed: false, mode: "corrupt" }, classify("browser", "tabs"), true).effect, "deny");
  assert.equal(policyDecision(session, classify("computer", "screenshot"), false).effect, "ask");
  assert.equal(policyDecision(session, classify("computer", "screenshot"), true).effect, "allow");
  session.enabled = false;
  assert.equal(policyDecision(session, classify("browser", "tabs"), true).effect, "deny");
});

test("disabled session and emergency stop block actions and kill children", async () => {
  let killed = 0;
  const child = { kill: () => { killed++; }, once: () => {} };
  const { service } = mockService({
    spawn: () => child
  });
  await assert.rejects(service.execute({ scope: "browser", action: "tabs" }), /disabled/);
  service.configure({ enabled: true, mode: "full", roots: [] });
  service._children.add(child);
  service.emergencyStop("test");
  assert.equal(killed, 1);
  assert.equal(service.status().enabled, false);
  await assert.rejects(service.execute({ scope: "browser", action: "tabs", approved: true }), /disabled|Emergency/);
});

test("browser navigate inspect click type scroll screenshot with approval and redaction", async () => {
  const { service, input, approval } = mockService();
  service.configure({ enabled: true, mode: "ask", roots: [] });
  approval.value = false;
  await assert.rejects(service.execute({ scope: "browser", action: "navigate", args: { url: "https://example.com" }, approved: true }), /denied by user/);
  approval.value = true;
  const nav = await service.execute({ scope: "browser", action: "navigate", args: { url: "https://example.com" }, approved: true });
  assert.equal(nav.result.title, "Example");
  const inspected = await service.execute({ scope: "browser", action: "inspect", approved: true });
  assert.doesNotMatch(inspected.result.text, /supersecretvalue/);
  await service.execute({ scope: "browser", action: "click", args: { x: 10, y: 20 }, approved: true });
  await service.execute({ scope: "browser", action: "type", args: { text: "hello" }, approved: true });
  await service.execute({ scope: "browser", action: "scroll", args: { deltaY: 300 }, approved: true });
  const shot = await service.execute({ scope: "browser", action: "screenshot", approved: true });
  assert.match(shot.result.dataUrl, /^data:image\/jpeg;base64,/);
  assert.ok(input.some((event) => event.type === "mouseDown"));
  assert.ok(input.some((event) => event.type === "insert"));
  await assert.rejects(service.execute({ scope: "browser", action: "type", args: { text: "password=hunter2" }, approved: true }), /Secret-like/);
  await assert.rejects(service.execute({ scope: "browser", action: "navigate", args: { url: "file:///etc/passwd" }, approved: true }), /http and https/);
});

test("computer screenshot windows clipboard and scoped files", async () => {
  const root = testTempDir("agentforge-control-");
  try {
    fs.writeFileSync(path.join(root, "note.txt"), "hello file");
    fs.writeFileSync(path.join(root, ".env"), "TOKEN=secret");
    const { service } = mockService();
    service.configure({ enabled: true, mode: "full", roots: [root] });
    const shot = await service.execute({ scope: "computer", action: "screenshot", approved: true });
    assert.equal(shot.result.name, "Screen");
    const windows = await service.execute({ scope: "computer", action: "windows" });
    assert.equal(windows.result.windows[0].title, "Editor");
    const readFile = await service.execute({ scope: "computer", action: "file_read", args: { path: path.join(root, "note.txt") } });
    assert.equal(readFile.result.text, "hello file");
    await assert.rejects(service.execute({ scope: "computer", action: "file_read", args: { path: path.join(root, ".env") } }), /Secret-looking/);
    await assert.rejects(service.execute({ scope: "computer", action: "file_read", args: { path: "/etc/passwd" } }), /outside/);
    await service.execute({ scope: "computer", action: "file_write", args: { path: path.join(root, "out.txt"), text: "written" }, approved: true });
    assert.equal(fs.readFileSync(path.join(root, "out.txt"), "utf8"), "written");
    await service.execute({ scope: "computer", action: "clipboard_write", args: { text: "clip" }, approved: true });
    const clip = await service.execute({ scope: "computer", action: "clipboard_read", approved: true });
    assert.equal(clip.result.text, "clip");
    assert.ok(service.audit().length >= 8);
    assert.doesNotMatch(JSON.stringify(service.audit()), /hello file|written/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("scoped path symlink escape is blocked", () => {
  const root = testTempDir("agentforge-control-root-");
  const outside = testTempDir("agentforge-control-out-");
  try {
    fs.symlinkSync(outside, path.join(root, "link"));
    assert.throws(() => validateScopedPath(path.join(root, "link", "x.txt"), [root]), /outside/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test("OS helper commands are allowlisted and shell-free", () => {
  assert.deepEqual(helperCommand("linux", { DISPLAY: ":0" }, "key", { key: "Enter" }), { file: "xdotool", args: ["key", "Enter"] });
  assert.equal(helperCommand("linux", { DISPLAY: ":0" }, "key", { key: "Meta" }), null);
  const win = helperCommand("win32", {}, "type", { text: "a+b" });
  assert.equal(win.file, "powershell.exe");
  assert.doesNotMatch(win.args.join(" "), /a\+b/);
  assert.match(win.env.AGENTFORGE_CONTROL_TEXT, /a\{\+\}b/);
  assert.equal(helperCommand("linux", { WAYLAND_DISPLAY: "wayland-1" }, "type", { text: "hi" }).file, "wtype");
});

test("rate limit and audit cap hold under stress", async () => {
  const { service } = mockService();
  service.configure({ enabled: true, mode: "full", roots: [] });
  for (let i = 0; i < 6; i++) await service.execute({ scope: "computer", action: "screenshot", approved: true });
  await assert.rejects(service.execute({ scope: "computer", action: "screenshot", approved: true }), /Rate limit/);
  for (let i = 0; i < 600; i++) service.configure({ mode: "full" });
  assert.ok(service.audit().length <= 500);
});

test("UI, IPC, tools, packaging, and docs are wired", () => {
  const app = read("app.js"), core = read("core.js"), panel = read("control-panel.js"),
    main = read("desktop/main.js"), preload = read("desktop/preload.js"), html = read("index.html");
  for (const text of ["browser_control", "computer_control", "Emergency stop", "Control active", "native main-process"]) assert.ok(panel.includes(text), text);
  assert.match(main, /Approve once/);
  assert.match(main, /confirmAction/);
  assert.doesNotMatch(panel, /approved: Boolean|approved: true/);
  assert.match(app, /\["control", "Control"/);
  assert.match(app, /AgentForgeControl\.toolDefinitions/);
  assert.match(app, /AgentForgeControl\.executeTool/);
  assert.match(core, /controlSensitive/);
  assert.match(main, /createControlService/);
  assert.match(main, /agentforge-control-execute/);
  assert.match(main, /updateControlIndicator/);
  assert.match(main, /controlService\.dispose/);
  assert.match(preload, /control: Object\.freeze/);
  assert.match(html, /control-panel\.js/);
  assert.match(read("desktop/package.json"), /"control\.js"/);
  assert.match(read("desktop/package.json"), /control-panel\.js/);
  assert.match(read("sw.js"), /control-panel\.js/);
  for (const file of ["README.md", "GUIDE.md", "guide.js", "docs/CONTROL.md"]) {
    assert.match(read(file), /Browser & computer control|browser and computer control/i, file);
  }
});
