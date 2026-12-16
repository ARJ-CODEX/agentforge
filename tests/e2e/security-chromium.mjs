import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const types = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json", ".ico": "image/x-icon"
};
const server = http.createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  if (pathname === "/") pathname = "/index.html";
  const file = path.join(root, pathname);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end("not found");
  }
  res.writeHead(200, {
    "Content-Type": types[path.extname(file)] || "application/octet-stream",
    "Cache-Control": "no-store"
  });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

let chromium;
try {
  ({ chromium } = await import(process.env.PLAYWRIGHT_CORE_PATH || "playwright-core"));
} catch {
  console.error("playwright-core is required for this E2E script; install it outside the app bundle and set CHROMIUM_PATH if needed.");
  server.close();
  process.exit(2);
}
const executablePath = process.env.CHROMIUM_PATH || "";
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const checks = [];
const errors = [];
const check = (name, ok) => {
  checks.push([name, Boolean(ok)]);
  if (!ok) errors.push(`CHECK FAILED: ${name}`);
};
async function openPage(viewport, hash = "") {
  const page = await browser.newPage({ viewport });
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${port}/${hash}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  return page;
}
const noOverflow = (page) => page.evaluate(() =>
  document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

try {
  let page = await openPage({ width: 1440, height: 1000 });
  check("desktop loads without horizontal overflow", await noOverflow(page));
  const coreChecks = await page.evaluate(() => {
    const Core = window.AgentForgeCore;
    const call = (name, args) => ({ name, argumentsText: JSON.stringify(args) });
    const rules = [{ action: "read", resource: "*", effect: "allow" }];
    return {
      readOnly: Core.permissionDecisionForTool({ mode: "full", rules, workspaceRoots: ["/proj"], call: call("read_file", { path: "/proj/a.js" }) }).action,
      mcp: Core.permissionDecisionForTool({ mode: "full", rules, isMcp: true, workspaceRoots: ["/proj"], call: call("read_file", { path: "/proj/a.js" }) }).action,
      navigate: Core.permissionDecisionForTool({ mode: "full", rules, call: call("browser_control", { action: "navigate", url: "https://example.com" }) }).action,
      secretArgs: Core.permissionDecisionForTool({ mode: "full", rules, call: call("search_memory", { query: "token=synthetic" }) }).action,
      redacted: Core.redactCodeSecrets("https://example.com/?code=synthetic-code")
    };
  });
  check("read * allows only the plain read", coreChecks.readOnly === "allow");
  check("read * does not authorize MCP", coreChecks.mcp === "ask");
  check("agent navigate asks in Full Access", coreChecks.navigate === "ask");
  check("secret-like arguments ask", coreChecks.secretArgs === "ask");
  check("OAuth code query is redacted", !coreChecks.redacted.includes("synthetic-code"));

  await page.evaluate(() => window.AgentForgeBrowser.openByAgent("https://example.com/?token=synthetic-url"));
  await page.waitForTimeout(300);
  const approvalText = await page.evaluate(() => document.querySelector(".browser-approval")?.innerText || "");
  check("agent browser navigation shows approval", /Approve this navigation/.test(approvalText));
  check("agent approval URL is redacted", !approvalText.includes("synthetic-url"));
  await page.evaluate(() => document.querySelector(".browser-deny")?.click());
  await page.close();

  page = await openPage({ width: 1440, height: 1000 }, "#connections");
  await page.waitForTimeout(500);
  const connectionsText = await page.evaluate(() => document.body.innerText);
  check("connections section loads", /GitHub and Cloudflare|Connections/.test(connectionsText));
  check("Cloudflare returned-state field is visible", /Returned state/.test(connectionsText));
  check("connections desktop has no overflow", await noOverflow(page));
  await page.close();

  page = await openPage({ width: 390, height: 844 }, "#connections");
  await page.waitForTimeout(500);
  check("connections mobile has no overflow", await noOverflow(page));
  await page.close();

  page = await openPage({ width: 320, height: 700 }, "#settings");
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await page.waitForTimeout(500);
  check("320px large-font settings has no overflow", await noOverflow(page));
  const frames = await page.evaluate(async () => {
    const deltas = [];
    let last = performance.now();
    await new Promise((resolve) => {
      let count = 0;
      const tick = (time) => {
        deltas.push(time - last); last = time;
        if (++count < 60) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
    deltas.sort((a, b) => a - b);
    return { median: deltas[Math.floor(deltas.length / 2)], p95: deltas[Math.floor(deltas.length * 0.95)] };
  });
  console.log("frames", JSON.stringify(frames));
  check("median frame <= 20ms", frames.median <= 20);
  await page.close();
} finally {
  await browser.close();
  server.close();
}

const passed = checks.filter(([, ok]) => ok).length;
console.log(`checks ${passed}/${checks.length}`);
for (const [name, ok] of checks) if (!ok) console.log("FAIL", name);
console.log("console/page errors:", errors.length);
for (const error of errors.slice(0, 10)) console.log("ERR", String(error).slice(0, 300));
process.exit(errors.length ? 1 : 0);
