import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("navigation is grouped Work/Library/System covering every view once", () => {
  const app = read("app.js");
  const viewsBlock = app.match(/const VIEWS = \[([\s\S]*?)\n  \];/)[1];
  const views = [...viewsBlock.matchAll(/\["([a-z]+)",/g)].map((m) => m[1]);
  const groupsBlock = app.match(/const NAV_GROUPS = \[([\s\S]*?)\n  \];/)[1];
  const grouped = [...groupsBlock.matchAll(/, \[([^\]]*)\]\]/g)]
    .flatMap((m) => [...m[1].matchAll(/"([a-z]+)"/g)].map((x) => x[1]));
  assert.deepEqual([...grouped].sort(), [...views].sort());
  assert.equal(new Set(grouped).size, grouped.length, "no view appears twice");
  for (const label of ['"Work"', '"Library"', '"System"']) assert.ok(groupsBlock.includes(label));
  assert.ok(groupsBlock.indexOf('"chat"') < groupsBlock.indexOf('"code"'), "chat first in Work");
});

test("chats and folders stay visible and items open dedicated sections", () => {
  const app = read("app.js");
  assert.match(app, /NAV_HINTS = \{ chat: "Chats & folders" \}/);
  assert.match(app, /node\.dataset\.view = view/);
  assert.match(app, /navigate\(view\)/);
  assert.match(app, /navOpenGroup = navGroupFor\(view\)/);
  assert.match(app, /aria-expanded/);
  assert.match(app, /aria-current", "page"/);
  assert.match(app, /groupLabel\} · \$\{subtitle\}/, "group breadcrumb in top bar");
});

test("mobile drawer has Close control and accessible wiring", () => {
  const html = read("index.html"), app = read("app.js");
  assert.match(html, /id="drawer-close"[^>]*aria-label="Close menu"/);
  assert.match(html, /aria-controls="sidebar"/);
  assert.match(app, /drawer-close.*closeDrawer\(true\)/s);
  assert.match(app, /Escape[\s\S]*closeDrawer\(true\)/);
});

test("accordion animates smoothly, respects reduced motion, readable labels", () => {
  const css = read("style.css");
  assert.match(css, /\.nav-group-list\{[^}]*grid-template-rows:0fr/);
  assert.match(css, /\.nav-group\.open \.nav-group-list\{grid-template-rows:1fr/);
  assert.match(css, /\.nav-group-head\{[^}]*min-height:48px/);
  assert.match(css, /\.nav-label\{font-size:1rem/);
  assert.match(css, /\.nav-hint\{[^}]*font-size:\.875rem/);
  assert.match(css, /\.nav-group-inner\{[^}]*transition:opacity/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\s*\.nav-group-inner/);
  assert.match(css, /data-motion="reduced"\] \.nav-group-inner/);
});

test("docs describe grouped navigation in README, guide, and in-app guide", () => {
  for (const file of ["README.md", "GUIDE.md", "guide.js"]) {
    const text = read(file);
    assert.ok(text.includes("Work") && text.includes("Library") && text.includes("System"), file);
  }
  assert.match(read("GUIDE.md"), /chats and folders/);
  assert.match(read("sw.js"), /agentforge-v\d+/);
});

test("each section's contents live only inside its dedicated view", () => {
  const app = read("app.js");
  const dedicated = {
    memory: "renderMemory", skills: "renderSkills", tools: "renderTools",
    activity: "renderActivity", settings: "renderSettings", code: "renderCodeStudio",
    create: "renderCreate", tasks: "renderTasks", knowledge: "renderKnowledge"
  };
  for (const [view, fn] of Object.entries(dedicated)) {
    assert.ok(app.includes(`${view}: ${fn}`), `${view} maps to ${fn}`);
    assert.ok(app.includes(`function ${fn}(main)`), `${fn} renders into main only`);
  }
  /* Providers live inside Settings; usage bars inside Activity. */
  const settingsBody = app.slice(app.indexOf("function renderSettings(main)"));
  assert.match(settingsBody.slice(0, 4000), /provider/i);
  const activityBody = app.slice(app.indexOf("function renderActivity(main)"));
  assert.match(activityBody.slice(0, 6000), /usage/i);
  /* The menu itself renders only group headings, labels, and the chat hint:
     no memory/skill/provider/tool entries are listed outside their section. */
  const navBody = app.slice(app.indexOf("function renderNav()"), app.indexOf("function navigate("));
  /* Chats and compact task rows are the approved exception: both stay
     visible in the main menu; every other section stays dedicated. */
  assert.match(app, /sidebar-task/);
  assert.match(app, /Show all \$\{state\.tasks\.length\} tasks/);
  for (const leak of ["state.memories", "state.skills", "state.providers", "state.mcpServers", "state.documents"]) {
    assert.ok(!navBody.includes(leak), `menu must not list ${leak}`);
  }
});

test("clean sidebar: compose icon, Search, Skills, Chats|Sections, conversation rows", () => {
  const html = read("index.html"), app = read("app.js"), css = read("style.css");
  for (const id of ["sidebar-new-chat", "sidebar-search", "sidebar-skills",
    "sidebar-tab-chats", "sidebar-tab-sections", "sidebar-chats"]) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(html.indexOf("sidebar-new-chat") < html.indexOf("sidebar-tabs"));
  assert.ok(html.indexOf("sidebar-tabs") < html.indexOf("sidebar-chats"));
  assert.match(app, /function renderSidebar\(\)/);
  assert.match(app, /sidebar-chat-row/);
  assert.match(app, /openSidebarConversation/);
  assert.match(app, /navigate\("skills"\)/);
  assert.match(app, /sidebarTab = view === "chat" \|\| view === "tasks" \? "chats" : "sections"/);
  assert.match(css, /\.sidebar-tab\{[^}]*min-height:44px/);
  assert.match(css, /\.sidebar-chat\{[^}]*min-height:44px/);
  assert.match(css, /\.sidebar-chat-title\{[^}]*text-overflow:ellipsis/);
});

test("top FORGE wordmark is vivid glossy red, readable, no overflow", () => {
  const html = read("index.html"), css = read("style.css");
  assert.match(html, /class="brand-wordmark" aria-label="AgentForge"/);
  assert.match(html, /<span class="brand-forge" aria-hidden="true">Forge<\/span>/);
  assert.match(html, /<span class="brand-forge-small">FORGE<\/span> workspace/);
  assert.match(css, /\.brand \.brand-forge,\.brand \.brand-forge-small\{[^}]*#ff1744[^}]*#e8002d/);
  assert.match(css, /linear-gradient\(112deg,transparent 0 34%,rgba\(255,214,222,\.75\)/, "reflective highlight");
  assert.match(css, /\.brand \.brand-wordmark\{[^}]*white-space:nowrap[^}]*font-size:1\.35rem/);
  assert.match(css, /@media\(max-width:380px\)\{[\s\S]*?\.brand \.brand-wordmark\{font-size:1\.22rem\}/);
  assert.match(css, /data-theme="light"\] \.brand \.brand-forge/);
});
