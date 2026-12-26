import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(mobileDir, "..");
const www = path.join(mobileDir, "www");
const files = [
  "index.html", "style.css", "core.js", "fetch-runtime.js", "permission-runtime.js", "app.js", "skills-data.js", "guide.js", "browser-panel.css", "browser-panel.js", "layout-resize.css", "layout-resize.js", "annotation.css", "annotation.js", "control-panel.css", "control-panel.js", "connections.css", "connections.js", "connections-ui.js", "ports-panel.css", "ports-panel.js", "sw.js",
  "manifest.webmanifest", "icon-192.png", "icon-512.png", "arj-home.webp", "arj-donate.webp",
  "icon-maskable-512.png", "apple-touch-icon.png", "favicon.ico", "LICENSE"
];
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });
for (const file of files) {
  const source = path.join(root, file);
  if (!fs.existsSync(source)) throw new Error(`Missing web asset: ${file}`);
  fs.copyFileSync(source, path.join(www, file));
}
console.log(`Staged ${files.length} web assets into mobile/www.`);
