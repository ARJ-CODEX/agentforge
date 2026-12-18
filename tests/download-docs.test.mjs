import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const VERSION = "1.2.14";
const ASSETS = [
  "AgentForge-1.2.14-android.apk",
  "AgentForge-1.2.14-windows-x64.zip",
  "AgentForge-1.2.14-linux-x86_64.AppImage",
  "AgentForge-1.2.14-linux-amd64.deb",
  "AgentForge-1.2.14-linux-x64.tar.gz",
];
test("download and version information is prominent and honest", () => {
  const readme = read("README.md"), guide = read("GUIDE.md"), inApp = read("guide.js");
  for (const text of [readme, guide]) {
    assert.ok(text.indexOf("## Download") >= 0 && text.indexOf("## Download") < 3000);
    assert.ok(text.includes(`Current version:** ${VERSION}`));
    assert.ok(text.includes("https://github.com/ARJ-CODEX/agentforge/releases"));
    assert.ok(text.includes(`tag \`v${VERSION}\``));
    for (const asset of ASSETS) assert.ok(text.includes(asset), asset);
    assert.ok(text.includes("signed with the A.R.J Android release key"));
    assert.ok(text.includes("unsigned"));
    assert.ok(text.includes("There is no Web/PWA release"));
    assert.ok(!text.includes("-web-pwa.zip"));
    assert.ok(!text.includes("1.1.0") && !text.includes("1.1.1"));
    assert.ok(text.includes("SHA-256") && text.includes("signing"));
    assert.ok(text.includes("CHANGELOG.md"));
    assert.ok(text.includes("No Pro checkout"));
  }
  assert.ok(inApp.includes("Download") && inApp.includes(VERSION) && inApp.includes("https://github.com/ARJ-CODEX/agentforge/releases"));
  for (const asset of ASSETS) assert.ok(inApp.includes(asset), asset);
  assert.ok(inApp.includes("signed with the A.R.J Android release key"));
  assert.ok(inApp.includes("There is no Web/PWA release"));
  assert.ok(!inApp.includes("-web-pwa.zip"));
  assert.ok(!inApp.includes("1.1.0") && !inApp.includes("1.1.1"));
});
test("in-app guide is synced verbatim from GUIDE.md and versions agree", () => {
  const guide = read("GUIDE.md"), inApp = read("guide.js"), core = read("core.js");
  const match = inApp.match(/const guideText = (".*");\n/s);
  assert.ok(match, "guideText literal present");
  assert.equal(JSON.parse(match[1]), guide);
  assert.ok(core.includes(`clientInfo: { name: "AgentForge", version: "${VERSION}" }`));
  assert.equal(JSON.parse(read("desktop/package.json")).version, VERSION);
  assert.equal(JSON.parse(read("mobile/package.json")).version, VERSION);
});
