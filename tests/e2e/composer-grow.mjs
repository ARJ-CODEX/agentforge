/* Real-Chromium composer auto-grow check (1.2.12).
   Usage: CHROME_PATH=/path/to/chrome node tests/e2e/composer-grow.mjs
   Types Persian multi-line text at 390x844: box must grow so all text is
   visible (no internal scroll), cap at 220px/38dvh with internal scroll
   for very long drafts, and shrink back when cleared.
   Writes docs/screenshot-composer-grow-1212.png. Exit 2 = no Chromium. */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const chromePath = process.env.CHROME_PATH || "";
if (!chromePath || !fs.existsSync(chromePath)) {
  console.error("CHROME_PATH must point at a Chromium binary; composer checks NOT run.");
  process.exit(2);
}
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
const server = http.createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  if (pathname === "/") pathname = "/index.html";
  const file = path.join(root, pathname);
  const rel = path.relative(root, file);
  if (rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end("not found");
  }
  res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "composer-grow-"));
const chrome = spawn(chromePath, [
  "--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "about:blank"
], { stdio: ["ignore", "pipe", "pipe"] });
let wsUrl = "";
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("chromium start timeout")), 30000);
  chrome.stderr.on("data", (chunk) => {
    const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) { wsUrl = match[1]; clearTimeout(timer); resolve(); }
  });
  chrome.once("exit", () => reject(new Error("chromium exited early")));
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const send = (method, params = {}, sessionId) => new Promise((resolve) => {
  const id = nextId++;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = "") => { checks.push([name, Boolean(ok), detail]); };

try {
  const { result: { targetId } } = await send("Target.createTarget", { url: `http://127.0.0.1:${port}/` });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  await call("Page.enable"); await call("Runtime.enable");
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const evaluate = async (expression) => {
    const msg = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (msg.result?.exceptionDetails) throw new Error(JSON.stringify(msg.result.exceptionDetails).slice(0, 500));
    return msg.result?.result?.value;
  };
  for (let i = 0; i < 40; i++) {
    if (await evaluate("!!document.querySelector('.composer textarea')").catch(() => false)) break;
    await sleep(500);
  }
  await sleep(600);
  const measure = () => evaluate(`(() => {
    const box = document.querySelector('.composer textarea');
    const r = box.getBoundingClientRect();
    const composer = document.querySelector('.composer').getBoundingClientRect();
    return { h: Math.round(r.height), clientH: box.clientHeight, scrollH: box.scrollHeight,
      overflowY: getComputedStyle(box).overflowY, capped: box.classList.contains('composer-textarea-capped'),
      dir: getComputedStyle(box).direction, composerBottom: Math.round(composer.bottom),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  })()`);

  const initial = await measure();
  console.log("initial", JSON.stringify(initial));
  check("starts compact (<=64px)", initial.h <= 64, String(initial.h));

  await evaluate("document.querySelector('.composer textarea').focus(); true");
  const medium = "سلام، این یک متن چندخطی است\nتا ببینیم باکس پیام بزرگ می‌شود\nو همه نوشته‌ها کامل دیده می‌شوند\nبدون اینکه داخل باکس اسکرول شود\nخط پنجم هم همین‌جا دیده می‌شود.";
  await call("Input.insertText", { text: medium });
  await sleep(400);
  const grown = await measure();
  console.log("grown", JSON.stringify(grown));
  check("box grows with multi-line text", grown.h > initial.h + 60, `${initial.h} -> ${grown.h}`);
  check("all text visible, no internal scroll", grown.scrollH <= grown.clientH + 2 && grown.overflowY === "hidden" && !grown.capped,
    `scrollH=${grown.scrollH} clientH=${grown.clientH} overflowY=${grown.overflowY}`);
  check("Persian text is RTL", grown.dir === "rtl", grown.dir);
  check("composer stays on screen", grown.composerBottom <= 844, String(grown.composerBottom));
  check("no horizontal overflow", grown.docOverflow <= 1, String(grown.docOverflow));

  const shot = await call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(root, "docs/screenshot-composer-grow-1212.png"),
    Buffer.from(shot.result.data, "base64"));

  const long = Array.from({ length: 30 }, (_, i) => `خط شماره ${i + 1} برای تست سقف ارتفاع باکس پیام`).join("\n");
  await evaluate(`(() => { const box = document.querySelector('.composer textarea');
    box.value = ${JSON.stringify(long)}; box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(400);
  const capped = await measure();
  console.log("capped", JSON.stringify(capped));
  check("very long draft hits the cap (<=220px)", capped.h <= 220 && capped.capped, String(capped.h));
  check("past the cap it scrolls internally", capped.overflowY === "auto" && capped.scrollH > capped.clientH,
    `scrollH=${capped.scrollH} clientH=${capped.clientH} overflowY=${capped.overflowY}`);
  check("composer still on screen at cap", capped.composerBottom <= 844, String(capped.composerBottom));

  await evaluate(`(() => { const box = document.querySelector('.composer textarea');
    box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(400);
  const cleared = await measure();
  console.log("cleared", JSON.stringify(cleared));
  check("shrinks back when cleared", cleared.h <= 64 && !cleared.capped, String(cleared.h));
} finally {
  let failed = 0;
  for (const [name, ok, detail] of checks) {
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
    if (!ok) failed++;
  }
  console.log(`${checks.length - failed}/${checks.length} composer-grow checks passed`);
  try { ws.close(); } catch { /* already closed */ }
  chrome.kill("SIGTERM");
  server.close();
  if (failed) process.exitCode = 1;
}
