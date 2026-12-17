import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");

test("back law: Android hardware Back and desktop close ask Stay/Exit", () => {
  const app = read("app.js");
  assert.ok(app.includes("window.__arjBack"), "in-page back handler");
  assert.ok(app.includes("window.__arjRequestExit"), "root exit prompt");
  assert.ok(app.includes('"Stay"') && app.includes('"Exit"'), "Stay/Exit options");
  assert.ok(app.includes('addListener("backButton"'), "Capacitor hardware Back registered");
  assert.ok(app.includes("modalCleanup.requestClose()"), "dirty modal guard reachable from hardware Back");
  assert.ok(app.includes("exitApp"), "Android exit after choice");
  const main = read("desktop/main.js");
  assert.ok(main.includes('mainWindow.on("close"'), "desktop close intercepted");
  assert.ok(main.includes("agentforge-confirm-exit"), "confirmed-exit IPC");
  assert.ok(main.includes("allowClose"), "close only after Exit choice");
  assert.ok(read("desktop/preload.js").includes("confirmExit"), "preload exposes confirmExit");
  assert.ok(read("GUIDE.md").includes("Back law"), "guide documents Back");
  assert.ok(read("guide.js").includes("Back law"), "in-app guide documents Back");
  assert.ok(read("docs/LESSONS_LEARNED.md").includes("Back law"), "lesson recorded");
  assert.ok(app.includes("dataset.safeChoice"), "Stay is the safe default choice");
  assert.ok(app.includes("initialFocus: safeButton"), "exit dialog moves focus to Stay");
  assert.ok(app.includes("onDismiss: () => { exitPromptOpen = false; }"),
    "Escape/backdrop dismissal acts as Stay and lets the prompt reopen");
});
