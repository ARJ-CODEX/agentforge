"use strict";
/* AgentForge secure side browser. Desktop uses isolated Electron
   WebContentsViews through a narrow preload bridge. Web/Android use a
   sandboxed iframe and clearly report sites that refuse embedding. */
(() => {
  const STORAGE_KEY = "agentforge.browser.v1";
  const MAX_TABS = 12, MAX_HISTORY = 100, MAX_BOOKMARKS = 100, MAX_AUDIT = 100;
  const SEARCH_URL = "https://duckduckgo.com/?q=";
  const desktop = () => window.agentForgeDesktop && window.agentForgeDesktop.browser;

  function normalizeBrowserUrl(value) {
    const raw = String(value || "").trim().slice(0, 4096);
    if (!raw) return "";
    if (/^(javascript|data|file|blob|about|chrome|devtools):/i.test(raw)) return "";
    let candidate = raw;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
      const hostLike = /^[^\s]+\.[^\s]{2,}(?:[/?#].*)?$/.test(candidate) ||
        /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#].*)?$/i.test(candidate);
      candidate = hostLike ? `https://${candidate}` : SEARCH_URL + encodeURIComponent(raw);
    }
    try {
      const url = new URL(candidate);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
      if (url.protocol === "http:" && !["localhost", "127.0.0.1", "::1"].includes(url.hostname)) {
        /* Plain HTTP is upgraded except explicit local development hosts. */
        url.protocol = "https:";
      }
      return url.toString();
    } catch { return ""; }
  }
  function redactUrl(value) {
    return String(value || "").replace(/([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth|authorization|code|key|password|passwd|secret|session|signature|token)=)[^&#\s"']+/gi, "$1[redacted]");
  }
  function cleanEntry(entry) {
    if (!entry || typeof entry !== "object") return null;
    const url = normalizeBrowserUrl(entry.url);
    if (!url) return null;
    return { url: redactUrl(url), title: redactUrl(String(entry.title || url)).slice(0, 200), at: Number(entry.at) || Date.now() };
  }
  function loadStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return {
        bookmarks: (Array.isArray(parsed.bookmarks) ? parsed.bookmarks : []).map(cleanEntry).filter(Boolean).slice(0, MAX_BOOKMARKS),
        history: (Array.isArray(parsed.history) ? parsed.history : []).map(cleanEntry).filter(Boolean).slice(0, MAX_HISTORY),
        audit: (Array.isArray(parsed.audit) ? parsed.audit : []).filter((x) => x && typeof x === "object").slice(0, MAX_AUDIT)
      };
    } catch { return { bookmarks: [], history: [], audit: [] }; }
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { normalizeBrowserUrl, cleanEntry, redactUrl, MAX_TABS };
    return;
  }

  const store = loadStore();
  let tabs = [], activeId = "", panel, viewport, tabStrip, address, status, progress, library, approvalBox;
  let boundsTimer = 0, loadTimer = 0, lastFocus = null, pendingAgent = null;
  let zoom = 1, deviceWidth = 0, expanded = false;
  const uid = () => `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const activeTab = () => tabs.find((tab) => tab.id === activeId) || null;
  const saveStore = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch { /* Browser storage is optional. */ } };
  const audit = (action, url, decision) => {
    store.audit.unshift({ action, url: redactUrl(url).slice(0, 500), decision, at: Date.now() });
    store.audit = store.audit.slice(0, MAX_AUDIT); saveStore();
  };
  function remember(tab) {
    if (!tab || !tab.url) return;
    const safeUrl = redactUrl(tab.url);
    store.history = store.history.filter((item) => item.url !== safeUrl);
    store.history.unshift({ url: safeUrl, title: redactUrl(tab.title || tab.url).slice(0, 200), at: Date.now() });
    store.history = store.history.slice(0, MAX_HISTORY); saveStore();
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function iconButton(label, text, action) {
    const node = el("button", "browser-icon-button", text);
    node.type = "button"; node.title = label; node.setAttribute("aria-label", label);
    node.addEventListener("click", action); return node;
  }
  function setStatus(text, kind = "") {
    if (!status) return;
    status.textContent = text; status.dataset.kind = kind;
  }
  function syncBounds() {
    const api = desktop(); if (!api || !panel || panel.hidden) return;
    cancelAnimationFrame(boundsTimer);
    boundsTimer = requestAnimationFrame(() => {
      const rect = viewport.getBoundingClientRect();
      const width = deviceWidth ? Math.min(deviceWidth, rect.width) : rect.width;
      api.setBounds(activeId, {
        x: Math.round(rect.x + (rect.width - width) / 2), y: Math.round(rect.y),
        width: Math.max(0, Math.round(width)), height: Math.max(0, Math.round(rect.height)),
        visible: !panel.hidden && !libraryOpen()
      }).catch(() => setStatus("Desktop browser view is unavailable.", "error"));
    });
  }
  function libraryOpen() { return library && !library.hidden; }
  function renderTabs() {
    tabStrip.replaceChildren();
    for (const tab of tabs) {
      const item = el("div", `browser-tab${tab.id === activeId ? " active" : ""}`);
      const select = el("button", "browser-tab-title", tab.title || tab.url || "New tab");
      select.type = "button"; select.title = tab.url || "New tab";
      select.setAttribute("aria-selected", tab.id === activeId ? "true" : "false");
      select.addEventListener("click", () => activate(tab.id));
      const close = iconButton(`Close ${tab.title || "tab"}`, "✕", () => closeTab(tab.id));
      close.classList.add("browser-tab-close");
      item.append(select, close); tabStrip.append(item);
    }
    const add = iconButton("New browser tab", "＋", () => open("", { newTab: true }));
    add.classList.add("browser-new-tab"); tabStrip.append(add);
    const tab = activeTab();
    address.value = tab ? tab.url : "";
    panel.querySelector("[data-browser-back]").disabled = !tab || !tab.canGoBack;
    panel.querySelector("[data-browser-forward]").disabled = !tab || !tab.canGoForward;
    panel.querySelector("[data-browser-stop]").hidden = !tab || !tab.loading;
    panel.querySelector("[data-browser-reload]").hidden = Boolean(tab && tab.loading);
    progress.hidden = !tab || !tab.loading;
    const bookmarked = tab && store.bookmarks.some((item) => item.url === tab.url);
    const star = panel.querySelector("[data-browser-bookmark]");
    star.textContent = bookmarked ? "★" : "☆";
    star.setAttribute("aria-pressed", bookmarked ? "true" : "false");
  }
  function showFrame(tab) {
    viewport.querySelectorAll("iframe").forEach((frame) => { frame.hidden = frame.dataset.tabId !== tab.id; });
    if (desktop()) { syncBounds(); return; }
    let frame = viewport.querySelector(`iframe[data-tab-id="${CSS.escape(tab.id)}"]`);
    if (!frame) {
      frame = el("iframe", "browser-frame");
      frame.dataset.tabId = tab.id;
      frame.title = "Web page";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.setAttribute("sandbox", "allow-scripts allow-forms");
      frame.setAttribute("allow", "clipboard-write; fullscreen");
      frame.addEventListener("load", () => {
        tab.loading = false; clearTimeout(loadTimer);
        setStatus("Loaded in the side panel. Some sites may still refuse embedding.", "success");
        renderTabs();
      });
      viewport.append(frame);
    }
    frame.style.width = deviceWidth ? `${Math.min(deviceWidth, viewport.clientWidth)}px` : "100%";
    frame.style.left = deviceWidth ? `${Math.max(0, (viewport.clientWidth - Math.min(deviceWidth, viewport.clientWidth)) / 2)}px` : "0";
    frame.style.transform = `scale(${zoom})`;
    frame.style.transformOrigin = "top center";
    if (tab.url && frame.src !== tab.url) {
      tab.loading = true; frame.src = tab.url;
      clearTimeout(loadTimer);
      loadTimer = setTimeout(() => {
        if (tab.loading) setStatus("This site may refuse embedding in web/Android. Use Open externally.", "error");
      }, 9000);
    }
  }
  function activate(id) {
    activeId = id;
    const tab = activeTab(); if (!tab) return;
    renderTabs(); showFrame(tab); syncBounds();
  }
  async function navigate(tab, url) {
    tab.url = url; tab.title = url; tab.loading = true; tab.error = "";
    setStatus(desktop() ? "Loading securely on desktop…" : "Loading in a sandboxed frame…");
    renderTabs();
    if (desktop()) {
      try { await desktop().navigate(tab.id, url); }
      catch { tab.loading = false; setStatus("Navigation was blocked or failed.", "error"); renderTabs(); }
      syncBounds();
    } else showFrame(tab);
    remember(tab);
  }
  function open(rawUrl, options = {}) {
    const url = normalizeBrowserUrl(rawUrl);
    if (options.source === "agent" && !options.approved) return requestAgentApproval(url, options);
    ensurePanel();
    lastFocus = document.activeElement;
    panel.hidden = false;
    document.body.classList.add("browser-panel-open");
    requestAnimationFrame(() => panel.classList.add("open"));
    let tab = options.newTab ? null : tabs.find((item) => item.url === url);
    if (!tab) {
      if (tabs.length >= MAX_TABS) { setStatus(`Browser tab limit reached (${MAX_TABS}). Close a tab first.`, "error"); return Promise.resolve(false); }
      tab = { id: uid(), url: "", title: "New tab", loading: false, canGoBack: false, canGoForward: false };
      tabs.push(tab);
    }
    activeId = tab.id;
    renderTabs();
    if (url || tab.url) navigate(tab, url || tab.url); else { showFrame(tab); address.focus(); setStatus("Enter a web address or search."); }
    syncBounds();
    return Promise.resolve(true);
  }
  function adoptAgentTab(event) {
    const url = normalizeBrowserUrl(event.url);
    if (!url || !event.tabId) return;
    ensurePanel();
    panel.hidden = false;
    document.body.classList.add("browser-panel-open");
    requestAnimationFrame(() => panel.classList.add("open"));
    let tab = tabs.find((item) => item.id === event.tabId);
    if (!tab) {
      if (tabs.length >= MAX_TABS) { setStatus(`Browser tab limit reached (${MAX_TABS}). Close a tab first.`, "error"); return; }
      tab = { id: String(event.tabId), url, title: event.title || url, loading: false, canGoBack: false, canGoForward: false };
      tabs.push(tab);
    } else {
      tab.url = url;
      if (event.title) tab.title = String(event.title).slice(0, 200);
    }
    activeId = tab.id;
    renderTabs();
    remember(tab);
    syncBounds();
  }
  function requestAgentApproval(url, options) {
    if (!url) return Promise.resolve(false);
    if (pendingAgent) { audit("agent-open", url, "denied-pending"); return Promise.resolve(false); }
    ensurePanel();
    panel.hidden = false; document.body.classList.add("browser-panel-open");
    requestAnimationFrame(() => panel.classList.add("open"));
    pendingAgent = { url, options };
    approvalBox.hidden = false;
    approvalBox.querySelector("p").textContent = `An agent wants to open ${redactUrl(url)}. Approve this navigation?`;
    audit("agent-open", url, "pending");
    syncBounds();
    return Promise.resolve(false);
  }
  function closePanel() {
    if (!panel) return;
    panel.classList.remove("open");
    document.body.classList.remove("browser-panel-open");
    clearTimeout(loadTimer); cancelAnimationFrame(boundsTimer);
    /* Closing releases page processes/connections. Tab metadata remains so
       reopening restores addresses without zombie views or iframes. */
    viewport.querySelectorAll("iframe").forEach((frame) => frame.remove());
    for (const tab of tabs) tab.loading = false;
    const api = desktop();
    if (api) for (const tab of tabs) api.closeTab(tab.id).catch(() => {});
    setTimeout(() => { panel.hidden = true; }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  async function closeTab(id) {
    const index = tabs.findIndex((tab) => tab.id === id); if (index < 0) return;
    tabs.splice(index, 1);
    viewport.querySelector(`iframe[data-tab-id="${CSS.escape(id)}"]`)?.remove();
    if (desktop()) await desktop().closeTab(id).catch(() => {});
    if (!tabs.length) { activeId = ""; closePanel(); return; }
    if (activeId === id) activeId = tabs[Math.max(0, index - 1)].id;
    activate(activeId);
  }
  function renderLibrary() {
    library.replaceChildren();
    const head = el("div", "browser-library-head");
    head.append(el("strong", "", "Bookmarks & history"),
      iconButton("Close bookmarks and history", "✕", () => { library.hidden = true; syncBounds(); }));
    library.append(head);
    for (const [label, items] of [["Bookmarks", store.bookmarks], ["History", store.history]]) {
      library.append(el("h3", "", label));
      if (!items.length) library.append(el("p", "browser-empty", `No ${label.toLowerCase()} yet.`));
      for (const item of items.slice(0, 30)) {
        const row = el("button", "browser-library-row", item.title || item.url);
        row.type = "button"; row.title = item.url;
        row.addEventListener("click", () => { library.hidden = true; open(item.url); });
        library.append(row);
      }
    }
    const clear = el("button", "browser-clear", desktop() ? "Clear browser data" : "Clear bookmarks & history");
    clear.type = "button";
    clear.addEventListener("click", async () => {
      store.bookmarks = []; store.history = []; saveStore();
      if (desktop()) await desktop().clearData().catch(() => {});
      renderLibrary(); renderTabs(); setStatus("Browser data cleared.", "success");
    });
    library.append(clear);
  }
  function ensurePanel() {
    if (panel) return;
    panel = el("aside", "browser-panel");
    panel.id = "browser-panel"; panel.hidden = true;
    panel.setAttribute("aria-label", "Internal browser");
    const header = el("div", "browser-header");
    header.append(el("strong", "", "Browser"), el("span", "browser-mode", desktop() ? "Secure desktop" : "Sandboxed frame"),
      iconButton("Close browser panel", "✕", closePanel));
    tabStrip = el("div", "browser-tabs"); tabStrip.setAttribute("role", "tablist");
    const toolbar = el("div", "browser-toolbar");
    const back = iconButton("Back", "←", async () => { const tab = activeTab(); if (!tab) return; if (desktop()) await desktop().back(tab.id).catch(() => {}); else history.back(); });
    back.dataset.browserBack = "";
    const forward = iconButton("Forward", "→", async () => { const tab = activeTab(); if (tab && desktop()) await desktop().forward(tab.id).catch(() => {}); });
    forward.dataset.browserForward = "";
    const reload = iconButton("Reload", "↻", async () => { const tab = activeTab(); if (!tab) return; if (desktop()) await desktop().reload(tab.id).catch(() => {}); else navigate(tab, tab.url); });
    reload.dataset.browserReload = "";
    const stop = iconButton("Stop loading", "■", async () => { const tab = activeTab(); if (!tab) return; tab.loading = false; if (desktop()) await desktop().stop(tab.id).catch(() => {}); renderTabs(); });
    stop.dataset.browserStop = ""; stop.hidden = true;
    address = el("input", "browser-address");
    address.type = "search"; address.placeholder = "Search or enter web address";
    address.setAttribute("aria-label", "Search or enter web address"); address.autocomplete = "off";
    address.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const url = normalizeBrowserUrl(address.value);
      if (!url) { setStatus("Enter a valid http or https address.", "error"); return; }
      const tab = activeTab(); if (tab) navigate(tab, url); else open(url, { newTab: true });
    });
    const bookmark = iconButton("Bookmark this page", "☆", () => {
      const tab = activeTab(); if (!tab || !tab.url) return;
      const index = store.bookmarks.findIndex((item) => item.url === tab.url);
      if (index >= 0) store.bookmarks.splice(index, 1);
      else store.bookmarks.unshift({ url: redactUrl(tab.url), title: redactUrl(tab.title || tab.url).slice(0, 200), at: Date.now() });
      store.bookmarks = store.bookmarks.slice(0, MAX_BOOKMARKS); saveStore(); renderTabs();
    });
    bookmark.dataset.browserBookmark = "";
    const external = iconButton("Open externally", "↗", () => {
      const tab = activeTab(); if (!tab || !tab.url) return;
      if (desktop()) desktop().openExternal(tab.url).catch(() => {});
      else window.open(tab.url, "_blank", "noopener,noreferrer");
    });
    const libraryButton = iconButton("Bookmarks and history", "☰", () => {
      library.hidden = !library.hidden; if (!library.hidden) renderLibrary(); syncBounds();
    });
    const annotate = iconButton("Annotate page for agent", "↗✎", async () => {
      const tab = activeTab();
      if (!window.AgentForgeAnnotate) { setStatus("Annotation editor is unavailable.", "error"); return; }
      try { await window.AgentForgeAnnotate.openBrowser(tab || {}); }
      catch { setStatus("Page capture failed. Choose a screenshot to annotate instead.", "error"); window.AgentForgeAnnotate.pickImage({ source: "browser", title: tab?.title || "Browser screenshot", pageUrl: tab?.url || "" }); }
    });
    annotate.dataset.browserAnnotate = "";
    toolbar.append(back, forward, reload, stop, address, bookmark, libraryButton, annotate, external);
    const viewTools = el("div", "browser-view-tools");
    const zoomOut = iconButton("Zoom out", "−", () => setZoom(zoom - 0.1));
    const zoomLabel = el("button", "browser-zoom-label", "100%"); zoomLabel.type = "button"; zoomLabel.title = "Reset zoom";
    zoomLabel.addEventListener("click", () => setZoom(1));
    const zoomIn = iconButton("Zoom in", "＋", () => setZoom(zoom + 0.1));
    const device = el("select", "browser-device");
    device.setAttribute("aria-label", "Responsive device width");
    for (const [value, label] of [["0", "Responsive"], ["390", "Phone 390"], ["768", "Tablet 768"], ["1280", "Desktop 1280"]]) {
      const option = el("option", "", label); option.value = value; device.append(option);
    }
    device.addEventListener("change", () => {
      deviceWidth = Number(device.value) || 0;
      const tab = activeTab(); if (tab) showFrame(tab); syncBounds();
      setStatus(deviceWidth ? `Responsive width: ${deviceWidth}px.` : "Responsive width: full panel.");
    });
    const expand = iconButton("Expand browser panel", "⛶", () => {
      expanded = !expanded;
      panel.classList.toggle("expanded", expanded);
      expand.title = expanded ? "Restore browser panel" : "Expand browser panel";
      expand.setAttribute("aria-label", expand.title);
      requestAnimationFrame(syncBounds);
    });
    function setZoom(next) {
      zoom = Math.min(2, Math.max(0.5, Math.round(next * 10) / 10));
      zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
      const tab = activeTab();
      if (desktop() && tab) desktop().setZoom(tab.id, zoom).catch(() => {});
      else if (tab) showFrame(tab);
    }
    viewTools.append(el("span", "browser-view-label", "View"), zoomOut, zoomLabel, zoomIn, device, expand);
    progress = el("div", "browser-progress"); progress.hidden = true;
    status = el("p", "browser-status", desktop()
      ? "Desktop pages run isolated with no Node access. Downloads and device permissions are blocked."
      : "Web/Android uses a sandboxed frame. Sites that refuse embedding can be opened externally.");
    status.setAttribute("aria-live", "polite");
    approvalBox = el("div", "browser-approval"); approvalBox.hidden = true;
    approvalBox.append(el("strong", "", "Agent browser approval"), el("p", ""));
    const approve = el("button", "browser-approve", "Approve"); approve.type = "button";
    const deny = el("button", "browser-deny", "Deny"); deny.type = "button";
    approve.addEventListener("click", () => {
      if (!pendingAgent) return;
      const pending = pendingAgent; pendingAgent = null; approvalBox.hidden = true;
      audit("agent-open", pending.url, "approved");
      open(pending.url, { ...pending.options, approved: true });
    });
    deny.addEventListener("click", () => {
      if (pendingAgent) audit("agent-open", pendingAgent.url, "denied");
      pendingAgent = null; approvalBox.hidden = true; setStatus("Agent navigation denied.", "error"); syncBounds();
    });
    approvalBox.append(approve, deny);
    library = el("div", "browser-library"); library.hidden = true;
    viewport = el("div", "browser-viewport");
    viewport.append(el("div", "browser-placeholder", desktop() ? "Web app opens here in the side panel." : "Web app opens here when the site allows embedding."));
    panel.append(header, tabStrip, toolbar, viewTools, progress, status, approvalBox, library, viewport);
    document.body.append(panel);
    new ResizeObserver(syncBounds).observe(viewport);
    window.addEventListener("resize", syncBounds, { passive: true });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && panel && !panel.hidden && !libraryOpen()) closePanel();
    });
    const api = desktop();
    if (api && api.onEvent) api.onEvent((event) => {
      if (!event || typeof event !== "object") return;
      if (event.type === "popup") { open(event.url, { source: "agent", newTab: true }); return; }
      if (event.type === "agent-open") { adoptAgentTab(event); return; }
      if (event.type === "download-blocked") { setStatus("Download blocked for safety. Open externally if you trust this site.", "error"); audit("download", event.url, "blocked"); return; }
      const tab = tabs.find((item) => item.id === event.tabId); if (!tab) return;
      if (event.url) tab.url = event.url;
      if (event.title) tab.title = String(event.title).slice(0, 200);
      tab.loading = Boolean(event.loading);
      tab.canGoBack = Boolean(event.canGoBack); tab.canGoForward = Boolean(event.canGoForward);
      if (event.type === "error") setStatus(`Page failed to load (${event.error || "network error"}).`, "error");
      else if (!tab.loading && tab.url) { setStatus("Loaded securely on desktop.", "success"); remember(tab); }
      renderTabs(); syncBounds();
    });
  }
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest && event.target.closest("a[href], [data-browser-url]");
    if (!link || link.closest("#browser-panel") || link.hasAttribute("download")) return;
    const raw = link.dataset.browserUrl || link.href;
    const url = normalizeBrowserUrl(raw);
    if (!url) return;
    try {
      const parsed = new URL(url);
      if (parsed.origin === location.origin && !link.dataset.browserUrl) return;
    } catch { return; }
    event.preventDefault();
    open(url);
  }, true);
  window.addEventListener("pagehide", () => {
    clearTimeout(loadTimer); cancelAnimationFrame(boundsTimer);
    const api = desktop();
    if (api) for (const tab of tabs) api.closeTab(tab.id).catch(() => {});
  });
  async function resetAll() {
    pendingAgent = null;
    if (approvalBox) approvalBox.hidden = true;
    store.bookmarks = []; store.history = []; store.audit = [];
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* unavailable */ }
    const api = desktop();
    if (api) {
      for (const tab of tabs) await api.closeTab(tab.id).catch(() => {});
      if (api.clearData) await api.clearData().catch(() => {});
    }
    tabs = []; activeId = "";
    if (viewport) viewport.querySelectorAll("iframe").forEach((frame) => frame.remove());
    closePanel();
    return true;
  }
  window.AgentForgeBrowser = Object.freeze({
    open,
    openByAgent: (url) => open(url, { source: "agent", newTab: true }),
    close: closePanel,
    resetAll,
    audit: () => store.audit.slice()
  });
})();
