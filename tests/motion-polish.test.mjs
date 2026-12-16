import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const css = read("style.css");
const motion = css.slice(css.indexOf("/* Final motion polish"));

test("motion polish covers buttons, chats, messages, boxes, menus and composer", () => {
  for (const marker of [
    "button:not(:disabled):active", ".sidebar-chat", ".sidebar-task",
    ".message.user.message-enter", ".message.assistant.message-enter",
    ".grid>.card", ".conversation-list>.list-item", ".composer:focus-within",
    ".modal", ".toast.success", ".toast.error", ".field-error", ".is-loading",
    "motion-box-in", "motion-row-in", "motion-message-user", "motion-message-assistant"
  ]) assert.ok(motion.includes(marker), marker);
});

test("motion polish animates only compositor-friendly properties", () => {
  assert.doesNotMatch(motion, /transition:[^;}]*\b(width|height|top|left|right|bottom|margin|padding)\b/);
  assert.match(motion, /transform:translate3d/);
  assert.match(motion, /@media\(hover:none\)/);
});

test("reduced motion wins in the main and panel stylesheets", () => {
  assert.match(motion, /prefers-reduced-motion:reduce/);
  assert.match(motion, /html\[data-motion="reduced"\] button/);
  for (const file of ["browser-panel.css", "connections.css", "control-panel.css", "ports-panel.css"]) {
    const panel = read(file);
    assert.match(panel, /Motion polish/, file);
    assert.match(panel, /prefers-reduced-motion:reduce/, file);
    assert.match(panel, /data-motion="reduced"/, file);
  }
});
