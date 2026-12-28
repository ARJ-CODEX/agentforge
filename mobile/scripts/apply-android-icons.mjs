// Copy generated AgentForge launcher icons into the Android project.
// Run after `npx cap sync android`; the tracked android/res only carries XML,
// so the density mipmaps must be applied before assembling the APK.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const resources = path.join(mobileDir, "resources");
const resDir = path.join(mobileDir, "android", "app", "src", "main", "res");
if (!fs.existsSync(resDir)) {
  throw new Error("Android project not found. Run: npx cap add android");
}
let copied = 0;
for (const folder of fs.readdirSync(resources)) {
  if (!folder.startsWith("mipmap-")) continue;
  const sourceDir = path.join(resources, folder);
  const targetDir = path.join(resDir, folder);
  fs.mkdirSync(targetDir, { recursive: true });
  for (const file of fs.readdirSync(sourceDir)) {
    fs.copyFileSync(path.join(sourceDir, file), path.join(targetDir, file));
    copied += 1;
  }
}
console.log(`Applied ${copied} AgentForge launcher icon files.`);
