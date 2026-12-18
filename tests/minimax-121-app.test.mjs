/* MiniMax 121 app.js findings: behavioral tests.
   The real app.js + real core.js run in a vm against a small fake DOM
   (no jsdom in this repo), fake timers, and a fake Date.now that moves
   with those timers. Tests drive the UI (clicks, typing, file inputs,
   window events) and assert on toasts + persisted localStorage state.
   No source-text/regex assertions. */
process.env.TZ = "America/New_York";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const appSource = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const HOUR = 3600000, DAY = 86400000;

/* ---------- fake DOM ---------- */
class FakeText {
  constructor(text) { this.nodeType = 3; this.textContent = String(text); this.parentNode = null; }
  remove() { if (this.parentNode) this.parentNode._detach(this); }
}
function splitTopLevel(text, separator) {
  const parts = []; let depth = 0, quote = "", current = "";
  for (const ch of text) {
    if (quote) { current += ch; if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === "[") depth++;
    if (ch === "]") depth--;
    if (depth === 0 && separator.test(ch)) {
      if (current.trim()) parts.push(current.trim());
      current = ""; continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
function matchesCompound(node, compound) {
  if (!node || node.nodeType !== 1) return false;
  const tokens = compound.match(/(\*|[a-zA-Z][\w-]*)|#[\w-]+|\.[\w-]+|\[[^\]]+\]|:[a-z-]+(?:\([^)]*\))?/g) || [];
  if (tokens.join("") !== compound) return false;
  for (const token of tokens) {
    if (token === "*") continue;
    if (token.startsWith("#")) { if (node.id !== token.slice(1)) return false; }
    else if (token.startsWith(".")) { if (!node.classList.contains(token.slice(1))) return false; }
    else if (token.startsWith("[")) {
      const inner = token.slice(1, -1);
      const eq = inner.indexOf("=");
      if (eq === -1) { if (!node.hasAttribute(inner.trim())) return false; }
      else {
        const name = inner.slice(0, eq).trim();
        const value = inner.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
        if (node.getAttribute(name) !== value) return false;
      }
    } else if (token === ":last-child") {
      const siblings = node.parentNode ? node.parentNode.children : [node];
      if (siblings[siblings.length - 1] !== node) return false;
    } else if (token === ":first-child") {
      const siblings = node.parentNode ? node.parentNode.children : [node];
      if (siblings[0] !== node) return false;
    } else if (node.tagName !== token.toUpperCase()) return false;
  }
  return true;
}
function matchesSelector(node, selector) {
  return splitTopLevel(selector, /,/).some((group) => {
    const parts = splitTopLevel(group, /\s/);
    if (!matchesCompound(node, parts[parts.length - 1])) return false;
    let ancestor = node.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (ancestor && !matchesCompound(ancestor, parts[i])) ancestor = ancestor.parentNode;
      if (!ancestor) return false;
      ancestor = ancestor.parentNode;
    }
    return true;
  });
}
const kebab = (name) => name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
const camel = (name) => name.replace(/-([a-z])/g, (_m, c) => c.toUpperCase());

class FakeElement {
  constructor(tag, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this._classes = new Set();
    this._value = "";
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.files = [];
    this.scrollTop = 0; this.scrollHeight = 1000; this.clientHeight = 500;
    this.selectionStart = 0; this.selectionEnd = 0;
    const self = this;
    this.classList = {
      add: (...names) => names.forEach((n) => n && self._classes.add(n)),
      remove: (...names) => names.forEach((n) => self._classes.delete(n)),
      toggle: (name, force) => {
        const on = force === undefined ? !self._classes.has(name) : Boolean(force);
        if (on) self._classes.add(name); else self._classes.delete(name);
        return on;
      },
      contains: (name) => self._classes.has(name)
    };
    this.dataset = new Proxy({}, {
      get: (_t, prop) => self.attributes.get("data-" + kebab(String(prop))),
      set: (_t, prop, value) => { self.attributes.set("data-" + kebab(String(prop)), String(value)); return true; },
      deleteProperty: (_t, prop) => { self.attributes.delete("data-" + kebab(String(prop))); return true; }
    });
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get className() { return [...this._classes].join(" "); }
  set className(value) { this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean)); }
  get id() { return this.attributes.get("id") || ""; }
  set id(value) { this.attributes.set("id", String(value)); }
  get value() {
    if (this.tagName === "SELECT") {
      const selected = this.children.find((o) => o.selected) || this.children[0];
      return selected ? selected._value : this._value;
    }
    return this._value;
  }
  set value(next) {
    this._value = String(next ?? "");
    if (this.tagName === "SELECT") {
      for (const option of this.children) option.selected = option._value === this._value;
    }
  }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(value) {
    for (const child of [...this.childNodes]) this._detach(child);
    if (value !== "" && value !== undefined && value !== null) this.append(new FakeText(value));
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "class") this.className = value;
    if (name === "id") this.attributes.set("id", String(value));
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  _detach(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    if (node.parentNode === this) node.parentNode = null;
  }
  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === "string" ? new FakeText(node) : node;
      if (!child) continue;
      if (child.parentNode) child.parentNode._detach(child);
      child.parentNode = this;
      this.childNodes.push(child);
      if (child.nodeType === 1 && child.classList.contains("toast") && this.ownerDocument) {
        this.ownerDocument._toasts.push(child.textContent);
      }
    }
  }
  appendChild(node) { this.append(node); return node; }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) this._detach(child);
    this.append(...nodes);
  }
  remove() { if (this.parentNode) this.parentNode._detach(this); }
  contains(node) {
    let current = node;
    while (current) { if (current === this) return true; current = current.parentNode; }
    return false;
  }
  closest(selector) {
    let current = this;
    while (current) {
      if (current.nodeType === 1 && matchesSelector(current, selector)) return current;
      current = current.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, fn, options) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ fn, once: Boolean(options && options.once) });
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter((entry) => entry.fn !== fn));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    const list = [...(this.listeners.get(event.type) || [])];
    for (const entry of list) {
      if (entry.once) this.removeEventListener(event.type, entry.fn);
      entry.fn.call(this, event);
    }
    return true;
  }
  click() { if (!this.disabled) this.dispatchEvent(makeEvent("click")); }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  select() {}
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  setRangeText(text, start, end) {
    this._value = this._value.slice(0, start) + text + this._value.slice(end);
    this.selectionStart = this.selectionEnd = start + text.length;
  }
  getClientRects() { return [{}]; }
  getBoundingClientRect() { return { width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20 }; }
}
function makeEvent(type, props = {}) {
  return { type, bubbles: true, preventDefault() {}, stopPropagation() {}, ...props };
}
class FakeEvent {
  constructor(type, props = {}) { Object.assign(this, makeEvent(type, props)); }
}
class FakeDocument {
  constructor() {
    this._toasts = [];
    this.listeners = new Map();
    this.visibilityState = "visible";
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.documentElement.append(this.body);
    this.activeElement = this.body;
    const make = (tag, id, className, parent = this.body) => {
      const node = new FakeElement(tag, this);
      if (id) node.id = id;
      if (className) node.className = className;
      parent.append(node);
      return node;
    };
    const sidebar = make("aside", "sidebar", "sidebar");
    make("button", "drawer-close", "", sidebar);
    make("button", "sidebar-new-chat", "", sidebar);
    make("input", "sidebar-search", "", sidebar);
    make("button", "sidebar-skills", "", sidebar);
    make("button", "sidebar-tab-chats", "", sidebar);
    make("button", "sidebar-tab-sections", "", sidebar);
    make("div", "sidebar-chats", "", sidebar);
    make("nav", "main-nav", "", sidebar).hidden = true;
    make("button", "menu-button");
    make("button", "back-button");
    make("h1", "view-title");
    make("p", "view-subtitle");
    make("button", "new-chat-button");
    make("main", "main", "main");
    make("div", "drawer-backdrop", "backdrop").hidden = true;
    make("div", "modal-root");
    make("div", "toast-root", "toast-root");
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createTextNode(text) { return new FakeText(text); }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  contains(node) { return this.documentElement.contains(node); }
  addEventListener(type, fn, options) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ fn, once: Boolean(options && options.once) });
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter((entry) => entry.fn !== fn));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    for (const entry of [...(this.listeners.get(event.type) || [])]) {
      if (entry.once) this.removeEventListener(event.type, entry.fn);
      entry.fn(event);
    }
    return true;
  }
}
class FakeStorage {
  constructor() { this.map = new Map(); this.quota = Infinity; }
  get length() { return this.map.size; }
  key(index) { return [...this.map.keys()][index] ?? null; }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) {
    const text = String(value);
    let total = text.length;
    for (const [k, v] of this.map) if (k !== key) total += v.length;
    if (total > this.quota) {
      const error = new Error("QuotaExceededError: storage quota exceeded");
      error.name = "QuotaExceededError";
      throw error;
    }
    this.map.set(key, text);
  }
  removeItem(key) { this.map.delete(key); }
}

/* ---------- boot harness ---------- */
function seedState(mutate) {
  const state = Core.defaultState();
  if (mutate) mutate(state);
  return state;
}
function schedule(overrides = {}) {
  return { id: "schedule-1", title: "Reminder one", prompt: "note", kind: "reminder",
    agentId: "agent-general", runAt: Date.now() + HOUR, repeat: "none", enabled: true,
    lastRunAt: 0, lastStatus: "", createdAt: Date.now(), ...overrides };
}
async function flushMicrotasks(rounds = 30) {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}
function boot({ state, hash = "#chat", baseNow = Date.now(), quota = Infinity } = {}) {
  const document = new FakeDocument();
  const storage = new FakeStorage();
  storage.quota = quota;
  if (state) storage.map.set("agentforge.v1", JSON.stringify(state));
  let virtualMs = 0;
  let nextTimer = 1;
  const timers = new Map();
  const rafQueue = [];
  class FakeDate extends Date {
    static now() { return baseNow + virtualMs; }
  }
  const windowListeners = new Map();
  const sandbox = {
    console, document, localStorage: storage, sessionStorage: new FakeStorage(),
    AgentForgeCore: Core,
    location: { hash, protocol: "file:", hostname: "", reload() {} },
    history: { pushState() {}, replaceState() {} },
    navigator: {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    setTimeout: (fn, ms = 0, ...args) => {
      const id = nextTimer++;
      timers.set(id, { fn, at: virtualMs + Math.max(0, Number(ms) || 0), args });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    setInterval: () => 0, clearInterval: () => {},
    Event: FakeEvent, AbortController, TextEncoder, TextDecoder, URL, Blob,
    btoa, atob, crypto: globalThis.crypto, Date: FakeDate,
    fetch: async () => { throw new Error("network disabled in tests"); },
    Image: class { },
    scrollTo() {},
    addEventListener(type, fn, options) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push({ fn, once: Boolean(options && options.once) });
    },
    removeEventListener(type, fn) {
      const list = windowListeners.get(type) || [];
      windowListeners.set(type, list.filter((entry) => entry.fn !== fn));
    },
    dispatchEvent(event) {
      if (!event.target) event.target = sandbox;
      for (const entry of [...(windowListeners.get(event.type) || [])]) {
        if (entry.once) sandbox.removeEventListener(event.type, entry.fn);
        entry.fn(event);
      }
      return true;
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const runApp = () => vm.runInContext(appSource, sandbox, { filename: "app.js" });
  runApp();
  const harness = {
    sandbox, document, storage, runApp, baseNow,
    now: () => baseNow + virtualMs,
    toasts: () => [...document._toasts],
    persisted: () => JSON.parse(storage.getItem("agentforge.v1")),
    async flush() {
      for (let guard = 0; guard < 50 && rafQueue.length; guard++) {
        const callbacks = rafQueue.splice(0);
        for (const cb of callbacks) cb(virtualMs);
        await flushMicrotasks();
      }
      await flushMicrotasks();
    },
    async advance(ms) {
      const target = virtualMs + ms;
      for (let guard = 0; guard < 10000; guard++) {
        await harness.flush();
        let next = null;
        for (const [id, timer] of timers) {
          if (timer.at <= target && (!next || timer.at < next.timer.at)) next = { id, timer };
        }
        if (!next) break;
        timers.delete(next.id);
        virtualMs = Math.max(virtualMs, next.timer.at);
        next.timer.fn(...next.timer.args);
      }
      virtualMs = target;
      await harness.flush();
    },
    buttons(root = document.documentElement) {
      return root.querySelectorAll("button");
    },
    buttonByText(text, root = document.documentElement) {
      return harness.buttons(root).find((node) => node.textContent.trim() === text);
    },
    rowWith(text) {
      return document.querySelectorAll(".task-row")
        .find((row) => row.textContent.includes(text));
    },
    clickButton(text, root) {
      const node = harness.buttonByText(text, root);
      assert.ok(node, `button "${text}" exists`);
      node.click();
      return node;
    }
  };
  return harness;
}
function textFile(name, content, delay) {
  const bytes = new TextEncoder().encode(content);
  return { name, type: "text/plain", size: bytes.length,
    arrayBuffer: delay ? () => delay.promise.then(() => bytes.buffer) : async () => bytes.buffer,
    text: async () => content };
}

/* ---------- C1: chat search must not kill the scheduler ---------- */
test("C1: typing in chat search does not kill the calendar scheduler", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#chat", state: seedState((s) => {
    s.schedules = [schedule({ title: "Due reminder", runAt: baseNow - 1000 })];
  }) });
  await app.flush();
  const search = app.document.querySelectorAll("input")
    .find((node) => node.getAttribute("aria-label") === "Search conversations");
  assert.ok(search, "chat search box rendered");
  search.value = "hello";
  search.dispatchEvent(makeEvent("input"));
  search.value = "hello world";
  search.dispatchEvent(makeEvent("input"));
  await app.advance(3000);
  assert.ok(app.toasts().some((t) => t.includes("Reminder: Due reminder")),
    `scheduler still fired after search keystrokes; toasts=${JSON.stringify(app.toasts())}`);
  assert.equal(app.persisted().schedules[0].enabled, false);
});

/* ---------- Run now / cancelled / double fire ---------- */
test("Run now on a future daily reminder keeps the next occurrence and does not double-fire", async () => {
  const baseNow = Date.now();
  const runAt = baseNow + DAY;
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [schedule({ title: "Daily standup", runAt, repeat: "daily" })];
  }) });
  await app.flush();
  const row = app.rowWith("Daily standup");
  app.clickButton("Run now", row);
  app.clickButton("Run now", app.rowWith("Daily standup")); // double-click
  await app.flush();
  const reminders = app.toasts().filter((t) => t.includes("Reminder: Daily standup"));
  assert.equal(reminders.length, 1, `exactly one manual reminder, got ${JSON.stringify(app.toasts())}`);
  const saved = app.persisted().schedules[0];
  assert.equal(saved.runAt, runAt, "next occurrence not destroyed/shifted");
  assert.equal(saved.enabled, true);
});

test("Run now on a future one-time schedule does not disable it", async () => {
  const baseNow = Date.now();
  const runAt = baseNow + 2 * HOUR;
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [schedule({ title: "Once later", runAt, repeat: "none" })];
  }) });
  await app.flush();
  app.clickButton("Run now", app.rowWith("Once later"));
  await app.flush();
  const saved = app.persisted().schedules[0];
  assert.equal(saved.enabled, true);
  assert.equal(saved.runAt, runAt);
});

test("cancelled schedule does not fire via Run now", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [schedule({ title: "Cancelled one", runAt: baseNow + HOUR, enabled: false })];
  }) });
  await app.flush();
  app.clickButton("Run now", app.rowWith("Cancelled one"));
  await app.flush();
  assert.ok(!app.toasts().some((t) => t.includes("Reminder: Cancelled one")),
    `cancelled schedule stayed silent; toasts=${JSON.stringify(app.toasts())}`);
  assert.ok(app.toasts().some((t) => /cancelled/i.test(t)), "user is told why");
});

test("schedule cancelled while queued behind a running agent task never fires", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [
      schedule({ id: "schedule-a", title: "Agent A", kind: "agent", prompt: "hi", runAt: baseNow - 2000 }),
      schedule({ id: "schedule-b", title: "Agent B", kind: "agent", prompt: "hi", runAt: baseNow - 1000 })
    ];
  }) });
  await app.flush();
  await app.advance(1510); // tick: A starts, B is queued/deferred
  const rowB = app.rowWith("Agent B");
  assert.ok(rowB, "calendar still lists B while A runs");
  app.clickButton("Cancel", rowB);
  await app.advance(180000);
  const saved = app.persisted();
  assert.equal(saved.schedules.find((x) => x.id === "schedule-b").enabled, false);
  const titles = saved.conversations.map((c) => c.title);
  assert.ok(titles.some((t) => t.includes("Agent A")), `A ran: ${titles}`);
  assert.ok(!titles.some((t) => t.includes("Agent B")), `B never ran: ${titles}`);
});

test("reminder due in the same tick is not blocked behind a long agent task", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [
      schedule({ id: "schedule-a", title: "Slow agent", kind: "agent", prompt: "hi", runAt: baseNow - 2000 }),
      schedule({ id: "schedule-r", title: "Quick reminder", runAt: baseNow - 1000 })
    ];
  }) });
  await app.flush();
  await app.advance(1510);
  assert.ok(app.toasts().some((t) => t.includes("Reminder: Quick reminder")),
    `reminder fired without waiting for agent; toasts=${JSON.stringify(app.toasts())}`);
  await app.advance(60000);
});

test("deferral (snooze) does not shift a recurring schedule's anchor forever", async () => {
  const baseNow = new Date(2026, 5, 15, 9, 0, 0).getTime(); // Mon 09:00 local
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [
      schedule({ id: "schedule-a", title: "Blocker", kind: "agent", prompt: "hi", runAt: baseNow + DAY }),
      schedule({ id: "schedule-d", title: "Daily nine", kind: "agent", prompt: "hi", runAt: baseNow, repeat: "daily" })
    ];
  }) });
  await app.flush();
  app.clickButton("Run now", app.rowWith("Blocker")); // occupies activeRun
  app.document.dispatchEvent(makeEvent("visibilitychange")); // scheduler check while busy -> defer Daily
  await app.flush();
  await app.advance(240000);
  const daily = app.persisted().schedules.find((x) => x.id === "schedule-d");
  assert.equal(daily.runAt, baseNow + DAY,
    `next run stays 09:00 next day, got ${new Date(daily.runAt).toString()}`);
  assert.equal(daily.enabled, true);
});

test("DST: daily schedule keeps local wall-clock time across spring forward", async () => {
  const anchor = new Date(2026, 2, 7, 9, 0, 0).getTime(); // Sat 09:00 EST
  const baseNow = new Date(2026, 2, 9, 8, 0, 0).getTime(); // Mon 08:00 EDT
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [schedule({ title: "DST daily", runAt: anchor, repeat: "daily" })];
  }) });
  await app.flush();
  await app.advance(3000);
  const saved = app.persisted().schedules[0];
  const next = new Date(saved.runAt);
  assert.equal(next.getHours(), 9, `next run at 09:00 local, got ${next.toString()}`);
  assert.equal(next.getMinutes(), 0);
  assert.ok(saved.runAt > baseNow, "next run is in the future");
});

/* ---------- C2: quota / silent data loss ---------- */
test("quota: save trims attachment previews + old checkpoints, persists, and surfaces it", async () => {
  const baseNow = Date.now();
  const preview = "data:image/png;base64," + "A".repeat(400000);
  const state = seedState((s) => {
    s.schedules = [schedule({ title: "Future", runAt: baseNow + DAY })];
    s.conversations = [{ id: "conversation-1", agentId: "agent-general", folderId: "", title: "Big",
      pinned: false, archived: false, archivedAt: 0, createdAt: baseNow, updatedAt: baseNow,
      messages: [{ id: "message-1", role: "user", content: "see image", createdAt: baseNow, status: "complete",
        attachments: [{ id: "attachment-1", name: "big.png", mime: "image/png", kind: "image", size: 300000,
          extractedText: "caption kept", previewDataUrl: preview, width: 10, height: 10, warnings: [], createdAt: baseNow }] }] }];
    s.settings.activeConversationId = "conversation-1";
    const project = s.codeProjects[0];
    project.checkpoints = [1, 2, 3].map((n) => ({ id: `checkpoint-${n}`, label: `CP${n}`,
      createdAt: baseNow + n, files: [{ path: "app.js", content: "x".repeat(200000) }] }));
  });
  const fullSize = JSON.stringify(state).length;
  const app = boot({ baseNow, hash: "#calendar", state, quota: fullSize - 300000 });
  await app.flush();
  app.clickButton("Cancel", app.rowWith("Future")); // triggers save(true)
  await app.flush();
  const saved = app.persisted();
  assert.equal(saved.schedules[0].enabled, false, "the user's change itself was persisted");
  const attachment = saved.conversations[0].messages[0].attachments[0];
  assert.equal(attachment.previewDataUrl, "", "large preview trimmed to fit");
  assert.equal(attachment.extractedText, "caption kept", "extracted text kept");
  assert.ok(saved.codeProjects[0].checkpoints.length < 3, "old checkpoints trimmed");
  assert.ok(app.toasts().some((t) => /storage|trimmed|quota/i.test(t)),
    `trim surfaced to user; toasts=${JSON.stringify(app.toasts())}`);
});

test("quota: once schedule does not fire until its advance can be persisted (no duplicate on restart)", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", quota: 100, state: seedState((s) => {
    s.schedules = [schedule({ title: "Once due", runAt: baseNow - 1000 })];
  }) });
  await app.flush();
  await app.advance(120000);
  assert.ok(!app.toasts().some((t) => t.includes("Reminder: Once due")),
    `did not fire while advance could not persist; toasts=${JSON.stringify(app.toasts())}`);
  assert.ok(app.toasts().some((t) => /storage|quota|full/i.test(t)), "storage failure surfaced");
  assert.equal(app.persisted().schedules[0].enabled, true, "persisted copy untouched");
  app.storage.quota = Infinity;
  await app.advance(600000);
  const fires = app.toasts().filter((t) => t.includes("reminder: Once due"));
  assert.equal(fires.length, 1, `fires exactly once after storage recovers; toasts=${JSON.stringify(app.toasts())}`);
  assert.equal(app.persisted().schedules[0].enabled, false);
});

test("quota: failed schedule edit keeps the modal open, reverts, and retry saves exactly once", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", quota: 100, state: seedState((s) => {
    s.schedules = [schedule({ title: "Original", runAt: baseNow + DAY })];
  }) });
  await app.flush();
  app.clickButton("Edit", app.rowWith("Original"));
  await app.flush();
  const modal = app.document.querySelector("#modal-root");
  const titleInput = modal.querySelectorAll("input")[0];
  titleInput.value = "Renamed";
  app.clickButton("Save schedule", modal);
  await app.flush();
  assert.ok(app.buttonByText("Save schedule", app.document.querySelector("#modal-root")),
    "modal stayed open after failed save");
  assert.ok(!app.toasts().some((t) => t.includes("Schedule saved")), "no false success toast");
  assert.equal(app.persisted().schedules[0].title, "Original");
  app.storage.quota = Infinity;
  app.clickButton("Save schedule", app.document.querySelector("#modal-root"));
  await app.flush();
  const saved = app.persisted();
  assert.equal(saved.schedules.length, 1, "retry did not duplicate the schedule");
  assert.equal(saved.schedules[0].title, "Renamed");
});

test("checkpoint larger than the storage-safe cap is refused and surfaced, not silently kept", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#code", state: seedState((s) => {
    const project = s.codeProjects[0];
    project.files = [{ id: "code-file-1", path: "f1.js", content: "", draft: "small", updatedAt: baseNow },
      ...[2, 3, 4].map((n) => ({ id: `code-file-${n}`, path: `f${n}.js`,
        content: "", draft: "x".repeat(510000), updatedAt: baseNow }))];
    project.openFileIds = ["code-file-1"];
    project.activeFileId = "code-file-1";
    project.checkpoints = [];
    s.settings.activeCodeProjectId = project.id;
  }) });
  await app.flush();
  app.clickButton("Search & Tools");
  await app.flush();
  app.clickButton("Create checkpoint");
  await app.flush();
  assert.ok(!app.toasts().some((t) => t === "!Checkpoint created." || t.includes("Checkpoint created.")),
    `no false success; toasts=${JSON.stringify(app.toasts())}`);
  assert.ok(app.toasts().some((t) => /checkpoint/i.test(t) && /large|storage|refused|too/i.test(t)),
    `refusal surfaced; toasts=${JSON.stringify(app.toasts())}`);
  const savedRaw = app.storage.getItem("agentforge.v1");
  assert.equal(JSON.parse(savedRaw).codeProjects[0].checkpoints.length, 0);
});

test("200-schedule cap is surfaced on load instead of silently truncating", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = Array.from({ length: 201 }, (_v, i) =>
      schedule({ id: `schedule-${i}`, title: `S${i}`, runAt: baseNow + DAY + i * 1000 }));
  }) });
  await app.flush();
  assert.ok(app.document.documentElement.textContent.includes("Schedules (200)"));
  assert.ok(app.toasts().some((t) => /200/.test(t) && /schedule/i.test(t)),
    `cap surfaced; toasts=${JSON.stringify(app.toasts())}`);
  app.clickButton("New schedule");
  await app.flush();
  assert.ok(app.toasts().some((t) => /limit reached \(200\)/i.test(t)),
    `new schedule refused at cap; toasts=${JSON.stringify(app.toasts())}`);
});

/* ---------- file queue ---------- */
test("file queue: files added while a batch is processing are queued, not dropped", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#chat", state: seedState() });
  await app.flush();
  const fileInput = () => app.document.querySelectorAll("input").find((n) => n.type === "file" && n.multiple);
  let release;
  const gate = { promise: new Promise((resolve) => { release = resolve; }) };
  const first = fileInput();
  first.files = [textFile("first.txt", "first body", gate)];
  first.dispatchEvent(makeEvent("change"));
  await app.flush();
  const second = fileInput();
  second.files = [textFile("second.txt", "second body")];
  second.dispatchEvent(makeEvent("change"));
  await app.flush();
  release();
  await app.flush();
  await app.advance(1000);
  const text = app.document.documentElement.textContent;
  assert.ok(text.includes("first.txt"), "first attachment present");
  assert.ok(text.includes("second.txt"), `queued second attachment present; toasts=${JSON.stringify(app.toasts())}`);
});

test("file queue: batch over the per-message limit keeps what fits and reports the rest", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#chat", state: seedState() });
  await app.flush();
  const input = app.document.querySelectorAll("input").find((n) => n.type === "file" && n.multiple);
  input.files = Array.from({ length: 12 }, (_v, i) => textFile(`f${i}.txt`, `body ${i}`));
  input.dispatchEvent(makeEvent("change"));
  await app.flush();
  await app.advance(1000);
  const tray = app.document.querySelector(".attachment-tray");
  assert.ok(tray, "attachment tray rendered");
  assert.equal(tray.querySelectorAll(".attachment-card").length, Core.LIMITS.attachmentsPerMessage);
  assert.ok(app.toasts().some((t) => /2/.test(t) && /limit|skipped|at most/i.test(t)),
    `overflow reported; toasts=${JSON.stringify(app.toasts())}`);
});

test("attachment previews are capped in aggregate so pending images cannot blow the quota", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#chat", state: seedState() });
  await app.flush();
  const preview = "data:image/png;base64," + "A".repeat(1200000);
  for (const name of ["one.png", "two.png"]) {
    app.sandbox.dispatchEvent(makeEvent("agentforge:annotation-attachment", {
      detail: { attachment: { id: `attachment-${name}`, name, mime: "image/png", kind: "image",
        size: 900000, extractedText: "", previewDataUrl: preview, width: 10, height: 10,
        warnings: [], createdAt: baseNow } }
    }));
    await app.flush();
  }
  const tray = app.document.querySelector(".attachment-tray");
  assert.ok(tray, "tray rendered");
  assert.equal(tray.querySelectorAll(".attachment-card").length, 2, "both attachments kept");
  assert.equal(tray.querySelectorAll("img").length, 1, "second oversized preview stripped");
  assert.ok(app.toasts().some((t) => /preview|storage|large/i.test(t)),
    `preview trim surfaced; toasts=${JSON.stringify(app.toasts())}`);
});

/* ---------- listener accumulation / lifecycle ---------- */
test("loading app.js twice does not double-register listeners or the scheduler", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [schedule({ title: "Once only", runAt: baseNow - 1000 })];
  }) });
  await app.flush();
  app.runApp(); // second <script> execution in the same window
  await app.flush();
  app.sandbox.dispatchEvent(makeEvent("offline"));
  await app.advance(3000);
  assert.equal(app.toasts().filter((t) => t.includes("You are offline")).length, 1,
    `offline listener registered once; toasts=${JSON.stringify(app.toasts())}`);
  assert.equal(app.toasts().filter((t) => t.includes("Reminder: Once only")).length, 1);
});

test("pagehide stops the scheduler; pageshow (bfcache) restarts it exactly once", async () => {
  const baseNow = Date.now();
  const app = boot({ baseNow, hash: "#calendar", state: seedState((s) => {
    s.schedules = [schedule({ title: "Bfcache reminder", runAt: baseNow - 1000 })];
  }) });
  await app.flush();
  app.sandbox.dispatchEvent(makeEvent("pagehide"));
  await app.advance(60000);
  assert.ok(!app.toasts().some((t) => t.includes("Bfcache reminder")), "no fire while hidden/disposed");
  app.sandbox.dispatchEvent(makeEvent("pageshow", { persisted: true }));
  app.sandbox.dispatchEvent(makeEvent("pageshow", { persisted: true }));
  await app.advance(60000);
  assert.equal(app.toasts().filter((t) => t.includes("Reminder: Bfcache reminder")).length, 1,
    `fires once after restore; toasts=${JSON.stringify(app.toasts())}`);
});

test("CSP app side: progress bars use CSSOM style, never a style attribute", async () => {
  const app = boot({ hash: "#chat", state: seedState() });
  await app.flush();
  const contextTab = [...app.document.querySelectorAll(".chat-side-tab")]
    .find((node) => node.textContent === "Context");
  assert.ok(contextTab, "Context tab rendered");
  contextTab.click();
  await app.flush();
  const fill = app.document.querySelector(".context-bar-used");
  assert.ok(fill, "context bar rendered");
  assert.match(String(fill.style.transform || ""), /scaleX\(/);
  assert.equal(fill.getAttribute("style"), null);
});
