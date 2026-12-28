// Build dist/skill-pack.json from the committed skills-data.js bundle.
// The runtime loads window.AgentForgeSkillPack; tests (and release
// packaging) consume the same JSON as a standalone pack file.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "skills-data.js"), "utf8");
const start = source.indexOf("{");
const end = source.lastIndexOf("}");
if (start < 0 || end <= start) throw new Error("skills-data.js has no embedded JSON pack");
const pack = JSON.parse(source.slice(start, end + 1));
if (pack.type !== "skill-pack" || !Array.isArray(pack.skills) || pack.skills.length === 0) {
  throw new Error("skills-data.js does not contain a valid skill pack");
}
const outDir = path.join(root, "dist");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "skill-pack.json");
fs.writeFileSync(outFile, JSON.stringify(pack) + "\n", "utf8");
console.log("Wrote " + path.relative(root, outFile) + " (" + pack.skills.length + " skills)");
