"use strict";
(() => {
  const Core = window.AgentForgeCore;
  const STORAGE_KEY = "agentforge.v1";
  const DRAFT_KEY = "agentforge.draft.v1";
  const VIEWS = [
    ["chat", "Chat", "Work with your agents", "✦"],
    ["agents", "Agents", "Specialist agents and instructions", "◎"],
    ["memory", "Memory", "Persistent local memory", "◈"],
    ["knowledge", "Knowledge", "Documents and local search", "▤"],
    ["tasks", "Tasks", "Tasks and multi-step workflows", "✓"],
    ["code", "Code Studio", "Projects, editor, AI review, and command planning", "</>"],
    ["create", "Create", "Image, video, audio, and content studio", "✧"],
    ["prompts", "Prompts", "Saved prompt library and templates", "▣"],
    ["tools", "Tools & MCP", "Built-in tools and remote MCP servers", "⚙"],
    ["activity", "Activity", "Usage and local activity log", "↗"],
    ["support", "Pro / Support", "Plan, license key, sponsor, and support", "★"],
    ["settings", "Settings", "Providers, data, and privacy", "☰"]
  ];
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  let state = loadState();
  let currentView = "chat";
  let viewHistory = ["chat"];
  let activeRun = null;
  let mediaRun = null;
  let objectUrls = new Set();
  let modalCleanup = null;
  let modalStack = [];
  let workspaceEpoch = 0;
  let corruptStateQuarantined = false;
  let lastSaveErrorAt = 0;
  let downloadTimers = new Set();
  let searchTerms = {};
  let listLimits = {};
  let saveTimer = 0;
  let toastTimers = new Set();
  let disposed = false;
  let codeUi = { panel: "editor", treeLimit: 200, filter: "", search: "", replacement: "", regex: false, caseSensitive: false,
    aiPrompt: "", aiOutput: "", aiAction: "explain", contextMode: "active", proposal: null, undoStack: [], redoStack: [],
    commandGoal: "", commandText: "", mcpServerId: "", mcpToolName: "", mcpArgs: "{}", collapsedFolders: new Set() };
  let codeTimer = 0;
  let codeRun = null;
  let navBuilt = false;
  let drawerTimer = 0;
  let draftTimer = 0;
  let seenMessageIds = new Set();
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  /* Motion law: animate everything with transform/opacity only; reduced motion always wins. */
  function reducedMotion() {
    if (state.settings.motion === "reduced") return true;
    if (state.settings.motion === "full") return false;
    return reducedMotionQuery.matches;
  }
  function exitDelay(ms) { return reducedMotion() ? 0 : ms; }

  function loadState() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return Core.defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Stored workspace is invalid.");
      return Core.normalizeState(parsed);
    } catch {
      if (raw) {
        try {
          localStorage.setItem(`agentforge.corrupt.${Date.now()}`, raw.slice(0, 2000000));
          corruptStateQuarantined = true;
        } catch { /* Quarantine is best effort; never overwrite the original silently in this path. */ }
      }
      return Core.defaultState();
    }
  }
  /* Generated media bytes are kept in IndexedDB, not localStorage: a single
     8 MB asset would otherwise exhaust the ~5 MB localStorage quota and make
     every workspace save fail. Local state keeps metadata + stored flag. */
  const persistedMedia = new Set();
  let mediaDbPromise = null;
  function mediaDb() {
    if (!mediaDbPromise) {
      mediaDbPromise = new Promise((resolve, reject) => {
        if (!("indexedDB" in window)) { reject(new Error("IndexedDB unavailable.")); return; }
        const request = indexedDB.open("agentforge-media", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("assets");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB unavailable."));
      }).catch((error) => { mediaDbPromise = null; throw error; });
    }
    return mediaDbPromise;
  }
  async function mediaStore(mode, action) {
    const db = await mediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("assets", mode);
      const request = action(tx.objectStore("assets"));
      tx.oncomplete = () => resolve(request && request.result);
      tx.onerror = () => reject(tx.error || new Error("Media storage failed."));
      tx.onabort = () => reject(tx.error || new Error("Media storage aborted."));
    });
  }
  async function persistMediaAsset(asset) {
    if (!asset || !asset.url || !asset.url.startsWith("data:")) return;
    try {
      await mediaStore("readwrite", (store) => store.put(asset.url, asset.id));
      persistedMedia.add(asset.id);
      asset.stored = true;
    } catch {
      toast("Media could not be stored in IndexedDB; it is kept in local storage and may exceed the quota. Export or download it soon.", "error");
    }
  }
  async function hydrateMedia() {
    try {
      const records = await mediaStore("readonly", (store) => store.getAllKeys());
      const keys = new Set(Array.isArray(records) ? records : []);
      let migrated = false;
      for (const asset of state.mediaAssets) {
        if (asset.url && asset.url.startsWith("data:") && !persistedMedia.has(asset.id)) {
          await persistMediaAsset(asset);
          migrated = migrated || persistedMedia.has(asset.id);
        } else if (!asset.url && keys.has(asset.id)) {
          const url = await mediaStore("readonly", (store) => store.get(asset.id));
          if (typeof url === "string" && Core.validMediaUrl(url)) {
            asset.url = url; asset.stored = true; persistedMedia.add(asset.id);
          }
        }
      }
      if (migrated) save(true);
      if (currentView === "create" && !disposed) render();
    } catch { /* IndexedDB unavailable: media stays in localStorage as before. */ }
  }
  async function syncMediaStore() {
    persistedMedia.clear();
    try { await mediaStore("readwrite", (store) => store.clear()); } catch { return; }
    for (const asset of state.mediaAssets) await persistMediaAsset(asset);
    save(true);
  }
  function save(immediate = false) {
    const write = () => {
      saveTimer = 0;
      try {
        const serializable = persistedMedia.size ? {
          ...state,
          mediaAssets: state.mediaAssets.map((asset) => persistedMedia.has(asset.id) && asset.url && asset.url.startsWith("data:")
            ? { ...asset, url: "", stored: true } : asset)
        } : state;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
      }
      catch {
        const now = Date.now();
        if (now - lastSaveErrorAt > 30000) {
          lastSaveErrorAt = now;
          toast("Local storage is full or unavailable. Export a backup from Settings, then remove large media or projects.", "error");
        }
      }
    };
    if (immediate) { clearTimeout(saveTimer); write(); return; }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(write, 180);
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, className, onClick) {
    const node = el("button", className, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  function field(labelText, control, hint) {
    const label = el("label");
    label.append(el("span", "", labelText), control);
    if (hint) label.append(el("span", "muted small", hint));
    return label;
  }
  function input(value = "", type = "text", placeholder = "") {
    const node = el("input");
    node.type = type; node.value = value; node.placeholder = placeholder;
    if (type !== "password") node.autocomplete = "off";
    return node;
  }
  function textarea(value = "", placeholder = "") {
    const node = el("textarea");
    node.value = value; node.placeholder = placeholder;
    return node;
  }
  function select(options, value) {
    const node = el("select");
    for (const [optionValue, label] of options) {
      const option = el("option", "", label);
      option.value = optionValue;
      option.selected = optionValue === value;
      node.append(option);
    }
    return node;
  }
  function checkbox(labelText, checked) {
    const label = el("label", "checkbox-label");
    const box = input("", "checkbox");
    box.checked = checked;
    label.append(box, el("span", "", labelText));
    return { label, box };
  }
  function toast(message, type = "info") {
    const root = $("#toast-root");
    /* Cap the stack so rapid feedback never piles up layers. */
    while (root.children.length >= 4) root.firstElementChild.remove();
    const node = el("div", `toast ${type}`);
    node.append(el("span", "toast-icon", type === "success" ? "✓" : type === "error" ? "!" : "i"),
      el("span", "toast-text", message));
    root.append(node);
    const timer = setTimeout(() => {
      toastTimers.delete(timer);
      node.classList.add("toast-out");
      const removeTimer = setTimeout(() => { toastTimers.delete(removeTimer); node.remove(); }, exitDelay(220));
      toastTimers.add(removeTimer);
    }, 4600);
    toastTimers.add(timer);
  }
  function logActivity(type, message) {
    state.activity.unshift({ id: Core.id("activity"), type, message: Core.str(message, 1000), createdAt: Date.now() });
    state.activity = state.activity.slice(0, Core.LIMITS.activity);
  }
  function atLimit(collection, limit, label) {
    if (collection.length < limit) return false;
    toast(`${label} limit reached (${limit}). Delete or export older items first.`, "error");
    return true;
  }
  function activeAgent() {
    return state.agents.find((agent) => agent.id === state.settings.activeAgentId) || state.agents[0];
  }
  function providerFor(agent) {
    return state.providers.find((provider) => provider.id === agent.providerId) || state.providers[0];
  }
  function activeConversation(create = false) {
    let conversation = state.conversations.find((item) => item.id === state.settings.activeConversationId);
    if (!conversation && create) {
      conversation = {
        id: Core.id("conversation"), agentId: activeAgent().id, title: "New conversation",
        messages: [], createdAt: Date.now(), updatedAt: Date.now()
      };
      state.conversations.unshift(conversation);
      state.conversations = state.conversations.slice(0, Core.LIMITS.conversations);
      state.settings.activeConversationId = conversation.id;
      save();
    }
    return conversation || null;
  }
  function renderNav() {
    const nav = $("#main-nav");
    if (!navBuilt) {
      navBuilt = true;
      for (const [view, label, , icon] of VIEWS) {
        const node = button("", "nav-button", () => navigate(view));
        node.dataset.view = view;
        node.append(el("span", "nav-icon", icon), el("span", "", label));
        nav.append(node);
      }
    }
    for (const node of nav.children) {
      if (node.dataset.view === currentView) node.setAttribute("aria-current", "page");
      else node.removeAttribute("aria-current");
    }
  }
  function navigate(view, push = true, force = false) {
    if (!VIEWS.some(([name]) => name === view)) view = "chat";
    if (!force && currentView === "code" && view !== "code" && codeDirtyFiles().length) {
      showChoice("Unsaved code changes", "Save code drafts before leaving Code Studio, discard them, or stay and keep editing.", [
        ["Stay", "primary-button", () => {}],
        ["Discard drafts", "danger-button", () => { discardCodeDrafts(); navigate(view, push, true); }],
        ["Save & leave", "secondary-button", () => { saveAllCodeFiles(); navigate(view, push, true); }]
      ]);
      return false;
    }
    currentView = view;
    if (push && viewHistory[viewHistory.length - 1] !== view) {
      viewHistory.push(view);
      history.pushState({ agentForgeView: view }, "", `#${view}`);
    }
    closeDrawer();
    render("forward");
    window.scrollTo(0, 0);
    return true;
  }
  function goBack() {
    if (modalCleanup) { modalCleanup.requestClose(); return; }
    if (currentView === "code" && codeDirtyFiles().length) {
      const target = viewHistory.length > 1 ? viewHistory[viewHistory.length - 2] : "chat";
      showChoice("Unsaved code changes", "Save code drafts before going back, discard them, or stay and keep editing.", [
        ["Stay", "primary-button", () => {}],
        ["Discard drafts", "danger-button", () => { discardCodeDrafts(); navigate(target, false, true); }],
        ["Save & go back", "secondary-button", () => { saveAllCodeFiles(); navigate(target, false, true); }]
      ]);
      return;
    }
    if (viewHistory.length > 1) {
      viewHistory.pop();
      currentView = viewHistory[viewHistory.length - 1];
      history.replaceState({ agentForgeView: currentView }, "", `#${currentView}`);
      render("back");
      window.scrollTo(0, 0);
    } else {
      navigate("chat", false);
    }
  }
  function syncDrawerAccessibility() {
    const sidebar = $(".sidebar");
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    const open = sidebar.classList.contains("open");
    if (mobile && !open) { sidebar.setAttribute("inert", ""); sidebar.setAttribute("aria-hidden", "true"); }
    else { sidebar.removeAttribute("inert"); sidebar.removeAttribute("aria-hidden"); }
  }
  function openDrawer() {
    clearTimeout(drawerTimer);
    $(".sidebar").classList.add("open");
    const backdrop = $("#drawer-backdrop");
    backdrop.hidden = false;
    backdrop.classList.remove("backdrop-out");
    $("#menu-button").setAttribute("aria-expanded", "true");
    syncDrawerAccessibility();
    const first = $(".nav-button", $(".sidebar"));
    if (first) first.focus();
  }
  function closeDrawer(returnFocus = false) {
    const wasOpen = $(".sidebar").classList.contains("open");
    $(".sidebar").classList.remove("open");
    const backdrop = $("#drawer-backdrop");
    if (!backdrop.hidden && wasOpen) {
      backdrop.classList.add("backdrop-out");
      clearTimeout(drawerTimer);
      drawerTimer = setTimeout(() => { backdrop.hidden = true; backdrop.classList.remove("backdrop-out"); }, exitDelay(200));
    } else backdrop.hidden = true;
    $("#menu-button").setAttribute("aria-expanded", "false");
    syncDrawerAccessibility();
    if (returnFocus && wasOpen) $("#menu-button").focus();
  }
  function openModal(title, content, options = {}) {
    const previouslyFocused = document.activeElement;
    const backdrop = el("div", "modal-backdrop");
    const modal = el("section", "modal");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    const headingId = `modal-title-${modalStack.length}-${Date.now()}`;
    modal.setAttribute("aria-labelledby", headingId);
    const head = el("div", "modal-head");
    const heading = el("div");
    const titleNode = el("h2", "", title); titleNode.id = headingId;
    heading.append(titleNode);
    if (options.subtitle) heading.append(el("p", "muted", options.subtitle));
    const actions = el("div", "row");
    const back = button("← Back", "text-button", () => entry.requestClose());
    const close = button("✕", "icon-button", () => entry.requestClose());
    close.setAttribute("aria-label", "Close dialog");
    actions.append(back, close);
    head.append(heading, actions);
    modal.append(head, content);
    backdrop.append(modal);
    $("#modal-root").append(backdrop);
    let closed = false;
    const entry = {
      requestClose() {
        if (modalStack[modalStack.length - 1] !== entry) return;
        if (options.isDirty && options.isDirty()) {
          showChoice("Unsaved changes", "You have unsaved changes. What would you like to do?", [
            ["Stay", "primary-button", () => {}],
            ["Discard changes", "danger-button", () => {}]
          ], true);
          return;
        }
        closeModal(true);
      },
      close(immediate = false) {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKeydown, true);
        if (options.onClose) { try { options.onClose(); } catch { /* Cleanup must not block closing. */ } }
        if (previouslyFocused && previouslyFocused.focus && document.contains(previouslyFocused)) previouslyFocused.focus();
        const delay = immediate ? 0 : exitDelay(190);
        if (!delay) { backdrop.remove(); return; }
        backdrop.classList.add("modal-closing");
        backdrop.setAttribute("aria-hidden", "true");
        backdrop.inert = true;
        setTimeout(() => backdrop.remove(), delay);
      }
    };
    function onKeydown(event) {
      if (modalStack[modalStack.length - 1] !== entry) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); entry.requestClose(); }
      if (event.key === "Tab") {
        const focusable = $$("button,input,select,textarea,a[href],[tabindex]:not([tabindex='-1'])", modal)
          .filter((node) => !node.disabled && node.getClientRects().length);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    backdrop.addEventListener("mousedown", (event) => { if (event.target === backdrop) entry.requestClose(); });
    document.addEventListener("keydown", onKeydown, true);
    modalStack.push(entry);
    modalCleanup = entry;
    requestAnimationFrame(() => {
      const target = $("input,textarea,select", content) || close;
      if (target && modalStack[modalStack.length - 1] === entry) target.focus();
    });
    return modal;
  }
  function closeModal(force = false, immediate = false) {
    const entry = modalStack[modalStack.length - 1];
    if (!entry) return;
    if (!force) { entry.requestClose(); return; }
    modalStack.pop();
    modalCleanup = modalStack[modalStack.length - 1] || null;
    entry.close(immediate);
    // Discard-choice closes the choice first, then the dirty modal beneath it.
    if (entry.isDiscardChoice && modalStack.length) closeModal(true);
  }
  function showChoice(title, message, choices, nested = false) {
    const content = el("div");
    content.append(el("p", "choice-message", message));
    const row = el("div", "row");
    let acted = false;
    for (const [label, className, action] of choices) {
      row.append(button(label, className, () => {
        if (acted) return;
        acted = true;
        const entry = modalStack[modalStack.length - 1];
        if (entry && label === "Discard changes") entry.isDiscardChoice = true;
        closeModal(true);
        action();
      }));
    }
    content.append(row);
    return openModal(title, content);
  }
  function confirmAction(title, message, confirmLabel, action) {
    showChoice(title, message, [
      ["Cancel", "secondary-button", () => {}],
      [confirmLabel, "danger-button", action]
    ]);
  }
  function pageHead(title, subtitle, actions = []) {
    const wrap = el("div", "row between");
    const text = el("div");
    text.append(el("h2", "", title), el("p", "muted", subtitle));
    const row = el("div", "row");
    row.append(...actions);
    wrap.append(text, row);
    return wrap;
  }
  function searchBox(key, placeholder, renderFn) {
    const node = input(searchTerms[key] || "", "search", placeholder);
    node.className = "search";
    node.setAttribute("aria-label", placeholder);
    let timer = 0;
    node.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        searchTerms[key] = node.value;
        listLimits[key] = 50;
        renderFn();
        const next = $(`[data-search="${key}"]`);
        if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
      }, 140);
    });
    node.dataset.search = key;
    return node;
  }
  function paged(items, key) {
    const limit = listLimits[key] || 50;
    return { visible: items.slice(0, limit), hasMore: items.length > limit, limit };
  }
  function moreButton(key, total) {
    return button(`Show more (${total} total)`, "secondary-button", () => {
      listLimits[key] = (listLimits[key] || 50) + 50;
      render();
    });
  }
  function render(direction = "") {
    if (disposed) return;
    document.documentElement.dataset.theme = state.settings.theme === "light" ? "light" : "dark";
    document.documentElement.dataset.motion = state.settings.motion || "system";
    const [, title, subtitle] = VIEWS.find(([name]) => name === currentView) || VIEWS[0];
    const titleNode = $("#view-title"), subtitleNode = $("#view-subtitle");
    if (titleNode.textContent !== title) titleNode.textContent = title;
    if (subtitleNode.textContent !== subtitle) subtitleNode.textContent = subtitle;
    renderNav();
    const main = $("#main");
    main.replaceChildren();
    main.classList.toggle("code-main", currentView === "code");
    const views = { chat: renderChat, agents: renderAgents, memory: renderMemory, knowledge: renderKnowledge, tasks: renderTasks, code: renderCodeStudio, create: renderCreate, prompts: renderPrompts, tools: renderTools, activity: renderActivity, support: renderSupport, settings: renderSettings };
    if (!direction || reducedMotion()) { views[currentView](main); return; }
    const wrap = el("div", direction === "back" ? "view-enter view-enter-back" : "view-enter");
    main.append(wrap);
    views[currentView](wrap);
    /* Stagger only the first screenful; animating hundreds of nodes causes jank. */
    const items = wrap.querySelectorAll(".card, .list-item, .feature-row, .empty");
    const count = Math.min(items.length, 18);
    for (let i = 0; i < count; i++) {
      items[i].classList.add("enter-item");
      items[i].style.animationDelay = `${Math.min(i * 28, 280)}ms`;
    }
  }

  function contextFor(agent, prompt) {
    return {
      memories: agent.useMemory ? Core.searchMemories(state.memories, prompt, 5) : [],
      documents: agent.useKnowledge ? Core.searchDocuments(state.documents, prompt, 5) : []
    };
  }
  function systemPrompt(agent, context) {
    let text = `${agent.instructions}\n\nYou are ${agent.name}. Role: ${agent.role}.`;
    if (context.memories.length) text += `\n\nRelevant local memory:\n${context.memories.map((m) => `- ${m.text}`).join("\n")}`;
    if (context.documents.length) text += `\n\nRelevant local knowledge:\n${context.documents.map((d) => `[${d.title}] ${d.chunk}`).join("\n\n")}`;
    return text;
  }
  async function fetchAndRead(url, options, timeoutMs, externalSignal, maxBytes, asBlob = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Request timed out.")), timeoutMs);
    const onAbort = () => controller.abort(externalSignal.reason);
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort(externalSignal.reason);
      else externalSignal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const declared = Number(response.headers.get("content-length")) || 0;
      if (declared > maxBytes) { controller.abort(new Error("Response is too large.")); throw new Error("Response is too large."); }
      if (!response.body || typeof response.body.getReader !== "function") {
        if (asBlob) {
          const blob = await response.blob();
          if (blob.size > maxBytes) throw new Error("Response is too large.");
          return { response, blob, text: "" };
        }
        const text = await response.text();
        if (text.length > maxBytes) throw new Error("Response is too large.");
        return { response, text, blob: null };
      }
      const reader = response.body.getReader();
      const chunks = []; let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) { await reader.cancel(); throw new Error("Response is too large."); }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      if (asBlob) return { response, blob: new Blob([bytes], { type: response.headers.get("content-type") || "" }), text: "" };
      return { response, text: new TextDecoder().decode(bytes), blob: null };
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    }
  }
  /* Streaming provider call with byte/content caps and an idle timeout that
     resets on every chunk, so long answers are not killed by a total timer
     while a stalled connection still times out. Cancellation aborts the
     fetch and cancels the reader; partial content stays with the caller. */
  async function streamProviderOnce(provider, messages, tools, signal, onDelta, allowStream = true) {
    const isOllama = provider.type === "ollama";
    const headers = { "Content-Type": "application/json" };
    if (!isOllama && provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    const body = isOllama
      ? { model: provider.model, messages, stream: allowStream, options: { temperature: provider.temperature, num_predict: provider.maxTokens } }
      : { model: provider.model, messages, temperature: provider.temperature, max_tokens: provider.maxTokens, stream: allowStream };
    if (tools && tools.length) body.tools = tools;
    const url = isOllama ? `${provider.baseUrl}/api/chat` : `${provider.baseUrl}/chat/completions`;
    const controller = new AbortController();
    let idleTimer = 0;
    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(new Error("Provider stopped responding (idle timeout).")), provider.timeoutMs);
    };
    const onAbort = () => controller.abort(signal.reason);
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    armIdle();
    let reader = null;
    try {
      const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal });
      const declared = Number(response.headers.get("content-length")) || 0;
      if (declared > 5 * 1024 * 1024) { controller.abort(new Error("Response is too large.")); throw new Error("Response is too large."); }
      let content = "";
      let calls = [];
      const handleEvent = (event) => {
        const delta = Core.streamEventDelta(event, provider.type);
        if (delta.content) {
          content = (content + delta.content).slice(0, Core.LIMITS.text);
          if (onDelta) onDelta(content);
        }
        if (delta.fragments.length) calls = Core.mergeToolCallFragments(calls, delta.fragments);
      };
      const contentType = response.headers.get("content-type") || "";
      const streaming = allowStream && (isOllama ? !contentType.includes("application/json") : contentType.includes("text/event-stream"));
      if (!response.body || typeof response.body.getReader !== "function") {
        const text = await response.text();
        if (text.length > 5 * 1024 * 1024) throw new Error("Response is too large.");
        return parseProviderCompletion(provider, response, text, onDelta);
      }
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = streaming
        ? (isOllama ? Core.createNdjsonParser(handleEvent) : Core.createSseParser(handleEvent))
        : null;
      let total = 0;
      let buffered = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        armIdle();
        total += value.length;
        if (total > 5 * 1024 * 1024) { await reader.cancel(); throw new Error("Response is too large."); }
        const chunk = decoder.decode(value, { stream: true });
        if (parser) parser.push(chunk);
        else buffered += chunk;
      }
      const tail = decoder.decode();
      if (parser) { parser.push(tail); parser.flush(); }
      else buffered += tail;
      if (!response.ok) {
        let message = `Provider returned HTTP ${response.status}.`;
        try {
          const data = JSON.parse(buffered);
          message = Core.str(data.error && data.error.message, 1000, message);
        } catch { /* Keep the status message. */ }
        const error = new Error(Core.redactCodeSecrets(provider.apiKey ? message.split(provider.apiKey).join("[redacted-secret]") : message));
        error.status = response.status;
        throw error;
      }
      if (!parser) return parseProviderCompletion(provider, response, buffered, onDelta);
      return { content, toolCalls: Core.normalizeToolCalls(calls) };
    } finally {
      clearTimeout(idleTimer);
      if (signal) signal.removeEventListener("abort", onAbort);
      if (reader) { try { await reader.cancel(); } catch { /* Reader already closed. */ } }
    }
  }
  function parseProviderCompletion(provider, response, text, onDelta) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error("Provider returned invalid JSON."); }
    if (!response.ok) {
      const rawMessage = Core.str(data.error && data.error.message, 1000, `Provider returned HTTP ${response.status}.`);
      const error = new Error(Core.redactCodeSecrets(provider.apiKey ? rawMessage.split(provider.apiKey).join("[redacted-secret]") : rawMessage));
      error.status = response.status;
      throw error;
    }
    const message = provider.type === "ollama" ? data.message : data.choices && data.choices[0] && data.choices[0].message;
    let content = message && message.content;
    if (Array.isArray(content)) content = content.map((part) => part && typeof part.text === "string" ? part.text : "").join("");
    content = Core.str(content, Core.LIMITS.text);
    if (content && onDelta) onDelta(content);
    const rawCalls = message && Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const calls = rawCalls.map((call, index) => {
      const fn = call && call.function && typeof call.function === "object" ? call.function : {};
      return { index, id: Core.str(call && call.id, 100), name: Core.str(fn.name, 128),
        argumentsText: typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments || {}) };
    });
    return { content, toolCalls: Core.normalizeToolCalls(calls) };
  }
  function availableTools(agent) {
    if (!agent.useTools) return { definitions: [], mcpByName: new Map() };
    const definitions = Core.builtinToolDefinitions();
    const mcpByName = new Map();
    state.mcpServers.forEach((server, serverIndex) => {
      if (!server.enabled) return;
      for (const tool of server.tools) {
        if (definitions.length >= 64) break;
        const safeName = `mcp_${serverIndex}_${tool.name.replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 64);
        if (mcpByName.has(safeName)) continue;
        mcpByName.set(safeName, { server, tool });
        definitions.push({ type: "function", function: {
          name: safeName,
          description: `MCP tool ${tool.name} on ${server.name}. ${Core.str(tool.description, 400)}`,
          parameters: tool.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object" }
        } });
      }
    });
    return { definitions, mcpByName };
  }
  async function executeToolCall(call, mcpByName, signal) {
    const args = Core.parseToolArguments(call.argumentsText);
    const text = (value) => Core.str(String(value), 20000);
    switch (call.name) {
      case "calculator":
        return text(Core.calculate(Core.str(args.expression, 500).replace(/(\d+(?:\.\d+)?)%(?=\s*(?:[-+*/)]|$))/g, "($1/100)")));
      case "current_datetime":
        return `${new Date().toLocaleString("en-GB")} (${Intl.DateTimeFormat().resolvedOptions().timeZone || "local time"})`;
      case "text_transform":
        return text(Core.transformText(Core.str(args.text, 20000), Core.str(args.mode, 40)));
      case "search_memory": {
        const found = Core.searchMemories(state.memories, Core.str(args.query, 1000), 5);
        return found.length ? found.map((memory) => `- ${memory.text}`).join("\n") : "No matching memories.";
      }
      case "search_knowledge": {
        const found = Core.searchDocuments(state.documents, Core.str(args.query, 1000), 5);
        return found.length ? found.map((doc) => `[${doc.title}] ${doc.chunk}`).join("\n\n") : "No matching documents.";
      }
      case "save_memory": {
        const value = Core.str(args.text, 20000).trim();
        if (!value) throw new Error("Memory text is empty.");
        if (state.memories.length >= Core.LIMITS.memories) throw new Error("Memory limit reached.");
        state.memories.unshift({ id: Core.id("memory"), text: value, tags: ["agent"], pinned: false, createdAt: Date.now() });
        save(true);
        return "Saved to memory.";
      }
      case "create_task": {
        const title = Core.str(args.title, 300).trim();
        if (!title) throw new Error("Task title is empty.");
        if (state.tasks.length >= Core.LIMITS.tasks) throw new Error("Task limit reached.");
        state.tasks.unshift({ id: Core.id("task"), title, notes: Core.str(args.notes, 20000), status: "open", priority: "normal", createdAt: Date.now() });
        save(true);
        return `Task created: ${title}`;
      }
      default: {
        const target = mcpByName.get(call.name);
        if (!target) throw new Error(`Unknown tool: ${call.name}`);
        const client = new Core.McpClient(target.server, { timeoutMs: 60000 });
        try {
          await client.initialize(signal);
          const output = await client.callTool(target.tool.name, args, signal);
          return Core.redactCodeSecrets(text(JSON.stringify(output)));
        } finally { client.close(); }
      }
    }
  }
  function approveToolCall(call, mcpByName, signal) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
      const target = mcpByName.get(call.name);
      const where = target ? `MCP server "${target.server.name}", tool "${target.tool.name}"` : `Built-in tool "${call.name}"`;
      let argsPreview = call.argumentsText || "{}";
      try { argsPreview = JSON.stringify(Core.parseToolArguments(call.argumentsText), null, 2); } catch { /* Show raw bounded text. */ }
      const onAbort = () => { closeModal(true); finish(false); };
      if (signal) {
        if (signal.aborted) { finish(false); return; }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      showChoice("Approve tool call", `${where}\n\nArguments:\n${argsPreview.slice(0, 1500)}\n\nThe result will be sent back to the provider. Approval is always required.`, [
        ["Decline", "secondary-button", () => { if (signal) signal.removeEventListener("abort", onAbort); finish(false); }],
        ["Approve & run", "primary-button", () => { if (signal) signal.removeEventListener("abort", onAbort); finish(true); }]
      ]);
    });
  }
  async function runProviderMessages(agent, messages, signal, onStatus, systemOverride = "", options = {}) {
    const provider = providerFor(agent);
    const prompt = messages.length ? messages[messages.length - 1].content : "";
    const context = contextFor(agent, prompt);
    if (provider.type === "demo") {
      onStatus("Working offline…");
      const reply = Core.demoReply(prompt, context);
      const chunks = reply.match(/[\s\S]{1,90}/g) || [reply];
      let shown = "";
      for (const chunk of chunks) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 24);
          signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason || new Error("Cancelled.")); }, { once: true });
        });
        shown += chunk;
        if (options.onDelta) options.onDelta(shown);
      }
      return reply;
    }
    if (!provider.baseUrl) throw new Error("Provider URL is missing or unsafe. Use HTTPS, or HTTP on localhost/private network.");
    const history = [
      { role: "system", content: systemOverride || systemPrompt(agent, context) },
      ...messages.slice(-30)
    ];
    const toolset = options.withTools ? availableTools(agent) : { definitions: [], mcpByName: new Map() };
    let tools = toolset.definitions;
    let allowStream = true;
    onStatus(`Contacting ${provider.name}…`);
    for (let round = 0; round < 6; round++) {
      let result;
      try {
        result = await streamProviderOnce(provider, history, tools, signal, options.onDelta, allowStream);
      } catch (error) {
        /* Some providers reject tools or streaming with 400/404/422. Retry
           once without tools, then once without streaming, only when no
           partial content was shown yet. */
        const rejected = [400, 404, 422].includes(error.status) && !signal.aborted;
        if (rejected && tools.length) {
          tools = [];
          onStatus("Provider rejected tool definitions; retrying without tools…");
          round--;
          continue;
        }
        if (rejected && allowStream) {
          allowStream = false;
          onStatus("Provider rejected streaming; retrying without streaming…");
          round--;
          continue;
        }
        throw error;
      }
      if (!result.toolCalls.length || !tools.length) {
        if (!result.content.trim()) throw new Error("Provider returned an empty response.");
        return Core.str(result.content, Core.LIMITS.text);
      }
      history.push({ role: "assistant", content: result.content || "", tool_calls: result.toolCalls.map((call) => ({
        id: call.id, type: "function", function: { name: call.name, arguments: call.argumentsText || "{}" }
      })) });
      for (const call of result.toolCalls) {
        let output;
        const approved = await approveToolCall(call, toolset.mcpByName, signal);
        if (signal.aborted) throw signal.reason || new Error("Cancelled.");
        if (!approved) {
          output = "The user declined this tool call. Continue without it.";
          if (options.onToolEvent) options.onToolEvent(`${call.name} (declined)`);
        } else {
          onStatus(`Running tool ${call.name}…`);
          try {
            output = await executeToolCall(call, toolset.mcpByName, signal);
            state.usage.toolCalls++;
            logActivity("tool", `Tool ${call.name} ran after approval.`);
            if (options.onToolEvent) options.onToolEvent(`${call.name} (approved)`);
          } catch (error) {
            if (signal.aborted) throw error;
            output = `Tool error: ${Core.redactCodeSecrets(Core.str(error.message, 1000, "Tool failed."))}`;
            if (options.onToolEvent) options.onToolEvent(`${call.name} (error)`);
          }
        }
        history.push({ role: "tool", tool_call_id: call.id, content: Core.str(output, 20000) });
      }
      if (options.onDelta) options.onDelta("");
      onStatus(`Contacting ${provider.name}…`);
    }
    throw new Error("Tool-calling limit reached (6 rounds). Ask a narrower question.");
  }
  async function runProvider(agent, conversation, prompt, signal, onStatus, options = {}) {
    return runProviderMessages(agent, conversation.messages.slice(-30).map((m) => ({ role: m.role === "tool" ? "assistant" : m.role, content: m.content })), signal, onStatus, "", options);
  }
  function renderChat(main) {
    if (seenMessageIds.size > 4000) seenMessageIds = new Set([...seenMessageIds].slice(-1000));
    const layout = el("div", "chat-layout");
    const side = el("section", "card");
    side.append(el("h2", "", "Conversations"));
    const agentSelect = select(state.agents.map((a) => [a.id, a.name]), activeAgent().id);
    agentSelect.setAttribute("aria-label", "Active agent");
    agentSelect.addEventListener("change", () => {
      state.settings.activeAgentId = agentSelect.value;
      state.settings.activeConversationId = "";
      save(); render();
    });
    side.append(field("Agent", agentSelect));
    const list = el("div", "conversation-list");
    const conversations = state.conversations.filter((c) => c.agentId === activeAgent().id);
    if (!conversations.length) list.append(el("p", "muted", "No conversations yet."));
    for (const conversation of conversations.slice(0, 100)) {
      const item = button("", "list-item", () => {
        state.settings.activeConversationId = conversation.id;
        save(); render();
      });
      if (conversation.id === state.settings.activeConversationId) item.classList.add("active");
      item.append(el("strong", "", conversation.title), el("span", "muted small", ` ${conversation.messages.length} messages`));
      list.append(item);
    }
    side.append(list);
    const panel = el("section", "card");
    const agent = activeAgent();
    const provider = providerFor(agent);
    const head = el("div", "row between");
    const heading = el("div");
    heading.append(el("h2", "", agent.name), el("p", "muted", `${agent.role} · ${provider.name} · ${provider.model}`));
    head.append(heading, el("span", provider.type === "demo" ? "pill" : "pill red", provider.type === "demo" ? "Demo / connection test" : "Connected provider"));
    panel.append(head);
    const conversation = activeConversation(false);
    const messages = el("div", "messages");
    messages.setAttribute("aria-live", "polite");
    if (!conversation || !conversation.messages.length) {
      const empty = el("div", "empty");
      empty.append(el("h3", "", "Start a conversation"),
        el("p", "", provider.type === "demo"
          ? "You are using the offline Demo, so you can try everything now without an API key. Connect a provider in Settings when you want real model answers."
          : "Ask a question, calculate something, or use memory and knowledge. Tools run only after your approval."));
      const starters = el("div", "row starter-row");
      for (const starter of ["What is 240 * 0.15?", "Plan my day in 5 steps", "Explain streaming in simple words"]) {
        starters.append(button(starter, "secondary-button compact", () => {
          const box = $(".composer textarea");
          if (box) { box.value = starter; box.focus(); }
        }));
      }
      if (provider.type === "demo") starters.append(button("Connect a provider", "primary-button compact", () => navigate("settings")));
      empty.append(starters);
      messages.append(empty);
    } else {
      for (const message of conversation.messages.slice(-200)) {
        const node = el("article", `message ${message.role === "user" ? "user" : "assistant"}`);
        if (!seenMessageIds.has(message.id)) { seenMessageIds.add(message.id); node.classList.add("message-enter"); }
        node.append(el("span", "meta", message.role === "user" ? "You" : agent.name), document.createTextNode(message.content));
        messages.append(node);
      }
    }
    if (activeRun) {
      const typing = el("div", "message assistant");
      const indicator = el("span", "typing"); indicator.dataset.runStatus = "true";
      indicator.append(el("i"), el("i"), el("i"), el("span", "", activeRun.status || "Working…"));
      const partial = el("div", "partial-response", activeRun.partial || "");
      partial.dataset.runPartial = "true";
      typing.append(indicator, partial);
      messages.append(typing);
    }
    panel.append(messages);
    const composer = el("div", "composer");
    const draft = (() => { try { return localStorage.getItem(DRAFT_KEY) || ""; } catch { return ""; } })();
    const promptBox = textarea(draft, "Message your agent…");
    promptBox.setAttribute("aria-label", "Message");
    promptBox.addEventListener("input", () => {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        try { localStorage.setItem(DRAFT_KEY, promptBox.value.slice(0, 20000)); } catch { /* Draft persistence is best effort. */ }
      }, 250);
    });
    promptBox.addEventListener("blur", () => {
      clearTimeout(draftTimer);
      try { localStorage.setItem(DRAFT_KEY, promptBox.value.slice(0, 20000)); } catch { /* Draft persistence is best effort. */ }
    });
    promptBox.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); sendMessage(promptBox); }
    });
    const actions = el("div", "row between");
    actions.append(el("span", "muted small", "Enter to send · Shift+Enter for a new line"));
    if (activeRun) actions.append(button("Cancel", "danger-button", cancelActiveRun));
    else actions.append(button("Send", "primary-button", () => sendMessage(promptBox)));
    composer.append(promptBox, actions);
    panel.append(composer);
    if (conversation) {
      const tools = el("div", "row");
      tools.append(
        button("Rename", "secondary-button compact", () => renameConversation(conversation)),
        button("Export chat", "secondary-button compact", () => download(`${conversation.title}.md`, conversation.messages.map((m) => `## ${m.role}\n\n${m.content}`).join("\n\n"), "text/markdown")),
        button("Delete chat", "danger-button compact", () => confirmAction("Delete conversation", "Delete this conversation permanently?", "Delete", () => {
          state.conversations = state.conversations.filter((c) => c.id !== conversation.id);
          state.settings.activeConversationId = "";
          save(true); render(); toast("Conversation deleted.", "success");
        }))
      );
      panel.append(tools);
    }
    layout.append(side, panel);
    main.append(layout);
    requestAnimationFrame(() => { messages.scrollTop = messages.scrollHeight; });
  }
  function renameConversation(conversation) {
    const content = el("div");
    const title = input(conversation.title);
    const initial = title.value;
    content.append(field("Title", title));
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save", "primary-button", () => {
      conversation.title = Core.str(title.value.trim(), 200, "Conversation");
      save(true); closeModal(true); render(); toast("Conversation renamed.", "success");
    }));
    content.append(row);
    openModal("Rename conversation", content, { isDirty: () => title.value !== initial });
  }
  async function sendMessage(promptBox) {
    const prompt = promptBox.value.trim();
    if (!prompt || activeRun) return;
    const agent = activeAgent();
    const conversation = activeConversation(true);
    conversation.agentId = agent.id;
    if (!conversation.messages.length) conversation.title = prompt.slice(0, 70);
    conversation.messages.push({ id: Core.id("message"), role: "user", content: prompt, createdAt: Date.now(), status: "complete" });
    conversation.messages = conversation.messages.slice(-Core.LIMITS.messagesPerConversation);
    conversation.updatedAt = Date.now();
    promptBox.value = "";
    clearTimeout(draftTimer);
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* Ignore unavailable storage. */ }
    save(true);
    const controller = new AbortController();
    const epoch = workspaceEpoch;
    let streamFrame = 0;
    activeRun = { controller, status: "Working…", kind: "chat", partial: "" };
    render();
    let partial = "";
    const toolEvents = [];
    try {
      const reply = await runProvider(agent, conversation, prompt, controller.signal, (status) => {
        if (activeRun) {
          activeRun.status = status;
          const node = $("[data-run-status] span:last-child");
          if (node) node.textContent = status;
        }
      }, {
        withTools: agent.useTools,
        onDelta: (value) => {
          if (value) partial = value;
          if (activeRun) activeRun.partial = partial;
          if (streamFrame) return;
          streamFrame = requestAnimationFrame(() => {
            streamFrame = 0;
            const node = $("[data-run-partial]");
            if (!node) return;
            node.textContent = partial;
            const scroller = node.closest(".messages");
            if (scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 240) {
              scroller.scrollTop = scroller.scrollHeight;
            }
          });
        },
        onToolEvent: (label) => toolEvents.push(label)
      });
      if (epoch !== workspaceEpoch) return;
      const footer = toolEvents.length ? `\n\nTools: ${toolEvents.join(", ")}.` : "";
      conversation.messages.push({ id: Core.id("message"), role: "assistant", content: reply + footer, createdAt: Date.now(), status: "complete" });
      state.usage.requests++;
      state.usage.estimatedTokens += Core.estimateTokens(prompt + reply);
      logActivity("chat", `${agent.name} answered a message.`);
      toast("Response complete.", "success");
    } catch (error) {
      if (epoch !== workspaceEpoch) return;
      const cancelled = controller.signal.aborted;
      const kept = partial.trim()
        ? `${partial.trim()}\n\n[${cancelled ? "Cancelled" : "Interrupted"} — partial response kept.]`
        : cancelled ? "Request cancelled." : `Request failed: ${error.message || "Unknown error."}`;
      conversation.messages.push({
        id: Core.id("message"), role: "assistant", content: kept,
        createdAt: Date.now(), status: cancelled ? "cancelled" : "error"
      });
      logActivity(cancelled ? "cancel" : "error", cancelled ? "Chat request cancelled." : `Chat request failed: ${error.message}`);
      toast(cancelled ? "Request cancelled. Partial response kept." : error.message, cancelled ? "info" : "error");
    } finally {
      if (epoch === workspaceEpoch) {
        activeRun = null;
        conversation.updatedAt = Date.now();
        save(true);
        render();
      }
    }
  }
  function cancelActiveRun() {
    if (activeRun) activeRun.controller.abort(new Error("Cancelled by user."));
  }

  function renderAgents(main) {
    main.append(pageHead("Agents", "Create specialist agents with separate instructions, providers, memory, knowledge, and tool access.", [
      button("New agent", "primary-button", () => { if (!atLimit(state.agents, Core.LIMITS.agents, "Agent")) editAgent(null); })
    ]));
    const grid = el("div", "grid two");
    for (const agent of state.agents) {
      const card = el("article", "card");
      card.append(el("h3", "", agent.name), el("p", "muted", agent.role), el("p", "", agent.instructions));
      const pills = el("div", "row");
      pills.append(
        el("span", "pill", providerFor(agent).name),
        el("span", "pill", agent.useMemory ? "Memory on" : "Memory off"),
        el("span", "pill", agent.useKnowledge ? "Knowledge on" : "Knowledge off"),
        el("span", "pill", agent.useTools ? "Tools on" : "Tools off")
      );
      const actions = el("div", "row");
      actions.append(
        button("Use agent", "primary-button compact", () => { state.settings.activeAgentId = agent.id; state.settings.activeConversationId = ""; save(true); navigate("chat"); }),
        button("Edit", "secondary-button compact", () => editAgent(agent)),
        button("Duplicate", "secondary-button compact", () => {
          state.agents.push({ ...agent, id: Core.id("agent"), name: `${agent.name} copy`.slice(0, 120), createdAt: Date.now() });
          save(true); render(); toast("Agent duplicated.", "success");
        })
      );
      if (state.agents.length > 1) actions.append(button("Delete", "danger-button compact", () => confirmAction("Delete agent", `Delete ${agent.name}? Conversations will move to another agent.`, "Delete", () => {
        state.agents = state.agents.filter((item) => item.id !== agent.id);
        for (const conversation of state.conversations) if (conversation.agentId === agent.id) conversation.agentId = state.agents[0].id;
        if (state.settings.activeAgentId === agent.id) state.settings.activeAgentId = state.agents[0].id;
        save(true); render(); toast("Agent deleted.", "success");
      })));
      card.append(pills, actions);
      grid.append(card);
    }
    main.append(grid);
  }
  function editAgent(existing) {
    const agent = existing || { name: "", role: "", instructions: "Answer clearly and accurately.", providerId: state.providers[0].id, useMemory: true, useKnowledge: true, useTools: true };
    const content = el("div");
    const name = input(agent.name, "text", "Agent name");
    const role = input(agent.role, "text", "Role");
    const instructions = textarea(agent.instructions, "Instructions");
    const provider = select(state.providers.map((p) => [p.id, `${p.name} · ${p.model}`]), agent.providerId);
    const memory = checkbox("Use persistent memory", agent.useMemory);
    const knowledge = checkbox("Use knowledge base", agent.useKnowledge);
    const tools = checkbox("Allow tools", agent.useTools);
    content.append(field("Name", name), field("Role", role), field("Instructions", instructions), field("Provider", provider), memory.label, knowledge.label, tools.label);
    const snapshot = () => JSON.stringify([name.value, role.value, instructions.value, provider.value, memory.box.checked, knowledge.box.checked, tools.box.checked]);
    const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save agent", "primary-button", () => {
      if (!name.value.trim()) { toast("Agent name is required.", "error"); name.focus(); return; }
      const value = {
        id: existing ? existing.id : Core.id("agent"), name: name.value.trim().slice(0, 120),
        role: role.value.trim().slice(0, 300) || "General assistant", instructions: instructions.value.slice(0, 20000),
        providerId: provider.value, useMemory: memory.box.checked, useKnowledge: knowledge.box.checked,
        useTools: tools.box.checked, createdAt: existing ? existing.createdAt : Date.now()
      };
      if (existing) Object.assign(existing, value); else state.agents.push(value);
      logActivity("agent", `${existing ? "Updated" : "Created"} agent ${value.name}.`);
      save(true); closeModal(true); render(); toast("Agent saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit agent" : "New agent", content, { isDirty: () => snapshot() !== initial });
  }
  function renderMemory(main) {
    main.append(pageHead("Memory", "Persistent local facts agents can use. Pinned memories receive priority.", [
      button("Add memory", "primary-button", () => { if (!atLimit(state.memories, Core.LIMITS.memories, "Memory")) editMemory(null); })
    ]));
    main.append(searchBox("memory", "Search memory", render));
    const query = (searchTerms.memory || "").toLowerCase();
    const items = state.memories.filter((m) => !query || `${m.text} ${m.tags.join(" ")}`.toLowerCase().includes(query));
    if (!items.length) { main.append(el("div", "empty", "No memory found. Add a fact, preference, or project detail.")); return; }
    const page = paged(items, "memory");
    const grid = el("div", "grid two");
    for (const memory of page.visible) {
      const card = el("article", "card");
      card.append(el("p", "", memory.text));
      const pills = el("div", "row");
      if (memory.pinned) pills.append(el("span", "pill red", "Pinned"));
      for (const tag of memory.tags) pills.append(el("span", "pill", tag));
      const actions = el("div", "row");
      actions.append(
        button(memory.pinned ? "Unpin" : "Pin", "secondary-button compact", () => { memory.pinned = !memory.pinned; save(true); render(); }),
        button("Edit", "secondary-button compact", () => editMemory(memory)),
        button("Delete", "danger-button compact", () => confirmAction("Delete memory", "Delete this memory permanently?", "Delete", () => {
          state.memories = state.memories.filter((item) => item.id !== memory.id); save(true); render(); toast("Memory deleted.", "success");
        }))
      );
      card.append(pills, actions);
      grid.append(card);
    }
    main.append(grid);
    if (page.hasMore) main.append(moreButton("memory", items.length));
  }
  function editMemory(existing) {
    const content = el("div");
    const text = textarea(existing ? existing.text : "", "Memory text");
    const tags = input(existing ? existing.tags.join(", ") : "", "text", "Tags, separated by commas");
    const pinned = checkbox("Pin this memory", existing ? existing.pinned : false);
    content.append(field("Memory", text), field("Tags", tags), pinned.label);
    const snapshot = () => JSON.stringify([text.value, tags.value, pinned.box.checked]);
    const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save memory", "primary-button", () => {
      if (!text.value.trim()) { toast("Memory text is required.", "error"); return; }
      const value = {
        id: existing ? existing.id : Core.id("memory"), text: text.value.trim().slice(0, 20000),
        tags: tags.value.split(",").map((tag) => tag.trim().slice(0, 60)).filter(Boolean).slice(0, 20),
        pinned: pinned.box.checked, createdAt: existing ? existing.createdAt : Date.now()
      };
      if (existing) Object.assign(existing, value); else state.memories.unshift(value);
      save(true); closeModal(true); render(); toast("Memory saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit memory" : "Add memory", content, { isDirty: () => snapshot() !== initial });
  }
  function renderKnowledge(main) {
    main.append(pageHead("Knowledge", "Add text documents and search them locally. Relevant passages are supplied to agents.", [
      button("Add document", "primary-button", () => { if (!atLimit(state.documents, Core.LIMITS.documents, "Document")) editDocument(null); }),
      button("Import text file", "secondary-button", importTextFile)
    ]));
    main.append(searchBox("knowledge", "Search documents", render));
    const query = searchTerms.knowledge || "";
    if (query) {
      const results = Core.searchDocuments(state.documents, query, 10);
      const card = el("section", "card");
      card.append(el("h3", "", "Search results"));
      if (!results.length) card.append(el("p", "muted", "No matching passages."));
      for (const result of results) card.append(el("h4", "", result.title), el("p", "", result.chunk));
      main.append(card);
    }
    if (!state.documents.length) { main.append(el("div", "empty", "No documents yet. Add notes, manuals, research, or project text.")); return; }
    const page = paged(state.documents, "knowledge");
    const grid = el("div", "grid two");
    for (const documentItem of page.visible) {
      const card = el("article", "card");
      card.append(el("h3", "", documentItem.title), el("p", "muted", `${documentItem.text.length.toLocaleString()} characters · ${Core.chunkText(documentItem.text).length} passages`), el("p", "", documentItem.text.slice(0, 420)));
      const actions = el("div", "row");
      actions.append(
        button("Edit", "secondary-button compact", () => editDocument(documentItem)),
        button("Delete", "danger-button compact", () => confirmAction("Delete document", `Delete ${documentItem.title}?`, "Delete", () => {
          state.documents = state.documents.filter((item) => item.id !== documentItem.id); save(true); render(); toast("Document deleted.", "success");
        }))
      );
      card.append(actions);
      grid.append(card);
    }
    main.append(grid);
    if (page.hasMore) main.append(moreButton("knowledge", state.documents.length));
  }
  function editDocument(existing) {
    const content = el("div");
    const title = input(existing ? existing.title : "", "text", "Document title");
    const text = textarea(existing ? existing.text : "", "Paste document text");
    text.rows = 14;
    content.append(field("Title", title), field("Text", text, "Maximum 200,000 characters per document."));
    const snapshot = () => JSON.stringify([title.value, text.value]);
    const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save document", "primary-button", () => {
      if (!title.value.trim() || !text.value.trim()) { toast("Title and text are required.", "error"); return; }
      const value = { id: existing ? existing.id : Core.id("document"), title: title.value.trim().slice(0, 200), text: text.value.slice(0, Core.LIMITS.text), createdAt: existing ? existing.createdAt : Date.now() };
      if (existing) Object.assign(existing, value); else state.documents.unshift(value);
      logActivity("knowledge", `${existing ? "Updated" : "Added"} document ${value.title}.`);
      save(true); closeModal(true); render(); toast("Document saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit document" : "Add document", content, { isDirty: () => snapshot() !== initial });
  }
  function importTextFile() {
    const picker = input("", "file");
    picker.accept = ".txt,.md,.markdown,.csv,.json,text/plain,text/markdown";
    picker.addEventListener("change", async () => {
      const file = picker.files && picker.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) { toast("Text file must be 2 MB or smaller.", "error"); return; }
      try {
        const text = await file.text();
        state.documents.unshift({ id: Core.id("document"), title: file.name.slice(0, 200), text: text.slice(0, Core.LIMITS.text), createdAt: Date.now() });
        save(true); render(); toast("Document imported.", "success");
      } catch { toast("Could not read that file.", "error"); }
    });
    picker.click();
  }
  function renderTasks(main) {
    main.append(pageHead("Tasks & Workflows", "Track work and run repeatable multi-step agent workflows.", [
      button("New task", "primary-button", () => { if (!atLimit(state.tasks, Core.LIMITS.tasks, "Task")) editTask(null); }),
      button("New workflow", "secondary-button", () => { if (!atLimit(state.workflows, Core.LIMITS.workflows, "Workflow")) editWorkflow(null); })
    ]));
    const stats = el("div", "grid three");
    for (const [label, value] of [["Open", state.tasks.filter((t) => t.status === "open").length], ["Done", state.tasks.filter((t) => t.status === "done").length], ["Workflows", state.workflows.length]]) {
      const card = el("section", "card");
      card.append(el("div", "stat", String(value)), el("p", "muted", label));
      stats.append(card);
    }
    main.append(stats);
    const taskCard = el("section", "card");
    taskCard.append(el("h3", "", "Tasks"));
    if (!state.tasks.length) taskCard.append(el("p", "muted", "No tasks yet."));
    for (const task of state.tasks.slice(0, 100)) {
      const row = el("div", "row between");
      const text = el("div");
      text.append(el("strong", "", task.title), el("span", "muted small", ` · ${task.status} · ${task.priority}`));
      if (task.notes) text.append(el("p", "muted", task.notes));
      const actions = el("div", "row");
      actions.append(
        button(task.status === "done" ? "Reopen" : "Complete", "secondary-button compact", () => { task.status = task.status === "done" ? "open" : "done"; save(true); render(); }),
        button("Ask agent", "secondary-button compact", () => runTaskWithAgent(task)),
        button("Edit", "secondary-button compact", () => editTask(task)),
        button("Delete", "danger-button compact", () => confirmAction("Delete task", `Delete ${task.title}?`, "Delete", () => { state.tasks = state.tasks.filter((item) => item.id !== task.id); save(true); render(); }))
      );
      row.append(text, actions);
      taskCard.append(row);
    }
    main.append(taskCard);
    const workflowGrid = el("div", "grid two");
    for (const workflow of state.workflows) {
      const card = el("article", "card");
      card.append(el("h3", "", workflow.name), el("p", "muted", `${workflow.steps.length} steps`));
      const list = el("ol");
      for (const step of workflow.steps) list.append(el("li", "", step));
      card.append(list);
      if (workflow.lastResult) {
        const details = el("details");
        details.append(el("summary", "", "Last result"), el("p", "", workflow.lastResult));
        card.append(details);
      }
      const actions = el("div", "row");
      actions.append(
        button(activeRun ? "Running…" : "Run workflow", "primary-button compact", () => runWorkflow(workflow)),
        button("Edit", "secondary-button compact", () => editWorkflow(workflow)),
        button("Delete", "danger-button compact", () => confirmAction("Delete workflow", `Delete ${workflow.name}?`, "Delete", () => { state.workflows = state.workflows.filter((item) => item.id !== workflow.id); save(true); render(); }))
      );
      actions.firstChild.disabled = Boolean(activeRun);
      card.append(actions);
      workflowGrid.append(card);
    }
    main.append(workflowGrid);
  }
  function editTask(existing) {
    const content = el("div");
    const title = input(existing ? existing.title : "", "text", "Task title");
    const notes = textarea(existing ? existing.notes : "", "Notes");
    const priority = select([["low", "Low"], ["normal", "Normal"], ["high", "High"]], existing ? existing.priority : "normal");
    const status = select([["open", "Open"], ["done", "Done"], ["failed", "Failed"]], existing ? existing.status : "open");
    content.append(field("Title", title), field("Notes", notes), field("Priority", priority), field("Status", status));
    const snapshot = () => JSON.stringify([title.value, notes.value, priority.value, status.value]);
    const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save task", "primary-button", () => {
      if (!title.value.trim()) { toast("Task title is required.", "error"); return; }
      const value = { id: existing ? existing.id : Core.id("task"), title: title.value.trim().slice(0, 300), notes: notes.value.slice(0, 20000), priority: priority.value, status: status.value, createdAt: existing ? existing.createdAt : Date.now() };
      if (existing) Object.assign(existing, value); else state.tasks.unshift(value);
      save(true); closeModal(true); render(); toast("Task saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit task" : "New task", content, { isDirty: () => snapshot() !== initial });
  }
  function editWorkflow(existing) {
    const content = el("div");
    const name = input(existing ? existing.name : "", "text", "Workflow name");
    const agent = select(state.agents.map((a) => [a.id, a.name]), existing ? existing.agentId : activeAgent().id);
    const steps = textarea(existing ? existing.steps.join("\n") : "", "One step per line");
    steps.rows = 10;
    content.append(field("Name", name), field("Agent", agent), field("Steps", steps, "Each step receives the previous step result as context."));
    const snapshot = () => JSON.stringify([name.value, agent.value, steps.value]);
    const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save workflow", "primary-button", () => {
      const stepList = steps.value.split(/\r?\n/).map((step) => step.trim()).filter(Boolean).slice(0, 50);
      if (!name.value.trim() || !stepList.length) { toast("Workflow name and at least one step are required.", "error"); return; }
      const value = { id: existing ? existing.id : Core.id("workflow"), name: name.value.trim().slice(0, 120), agentId: agent.value, steps: stepList, lastRunAt: existing ? existing.lastRunAt : 0, lastResult: existing ? existing.lastResult : "" };
      if (existing) Object.assign(existing, value); else state.workflows.unshift(value);
      save(true); closeModal(true); render(); toast("Workflow saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit workflow" : "New workflow", content, { isDirty: () => snapshot() !== initial });
  }
  async function runTaskWithAgent(task) {
    if (activeRun) { toast("Another run is already active.", "error"); return; }
    state.settings.activeConversationId = "";
    navigate("chat");
    const conversation = activeConversation(true);
    const prompt = `Help me complete this task: ${task.title}\n\n${task.notes}`;
    conversation.messages.push({ id: Core.id("message"), role: "user", content: prompt, createdAt: Date.now(), status: "complete" });
    task.status = "running";
    save(true); render();
    const controller = new AbortController();
    activeRun = { controller, status: "Working on task…", kind: "task" };
    render();
    try {
      const reply = await runProvider(activeAgent(), conversation, prompt, controller.signal, (status) => { if (activeRun) activeRun.status = status; });
      conversation.messages.push({ id: Core.id("message"), role: "assistant", content: reply, createdAt: Date.now(), status: "complete" });
      task.status = "open";
      logActivity("task", `Agent worked on task ${task.title}.`);
    } catch (error) {
      task.status = controller.signal.aborted ? "open" : "failed";
      toast(controller.signal.aborted ? "Task run cancelled." : error.message, "error");
    } finally {
      activeRun = null; save(true); render();
    }
  }
  async function runWorkflow(workflow) {
    if (activeRun) { toast("Another run is already active.", "error"); return; }
    const agent = state.agents.find((item) => item.id === workflow.agentId) || activeAgent();
    const controller = new AbortController();
    activeRun = { controller, status: `Running ${workflow.name}…`, kind: "workflow" };
    render();
    let previous = "";
    const outputs = [];
    try {
      for (let index = 0; index < workflow.steps.length; index++) {
        if (controller.signal.aborted) throw new Error("Cancelled by user.");
        activeRun.status = `Step ${index + 1} of ${workflow.steps.length}`;
        render();
        const prompt = previous ? `${workflow.steps[index]}\n\nPrevious result:\n${previous}` : workflow.steps[index];
        const conversation = { messages: [{ role: "user", content: prompt }] };
        previous = await runProvider(agent, conversation, prompt, controller.signal, () => {});
        outputs.push(`Step ${index + 1}: ${workflow.steps[index]}\n${previous}`);
      }
      workflow.lastResult = outputs.join("\n\n").slice(0, Core.LIMITS.text);
      workflow.lastRunAt = Date.now();
      state.usage.requests += workflow.steps.length;
      logActivity("workflow", `Workflow ${workflow.name} completed.`);
      toast("Workflow complete.", "success");
    } catch (error) {
      workflow.lastResult = outputs.join("\n\n") || (controller.signal.aborted ? "Workflow cancelled." : `Workflow failed: ${error.message}`);
      logActivity(controller.signal.aborted ? "cancel" : "error", `Workflow ${workflow.name} ${controller.signal.aborted ? "cancelled" : "failed"}.`);
      toast(controller.signal.aborted ? "Workflow cancelled." : error.message, "error");
    } finally {
      activeRun = null; save(true); render();
    }
  }

  const MEDIA_TEMPLATES = {
    image: [["custom", "Custom image"], ["product", "Product visual"], ["poster", "Poster"], ["social", "Social media visual"], ["icon", "App icon concept"]],
    video: [["custom", "Custom video"], ["short", "Short vertical video"], ["product-demo", "Product demonstration"], ["explainer", "Explainer"]],
    audio: [["speech", "Speech"], ["music", "Music"], ["sound", "Sound effect"], ["podcast", "Podcast voice"]],
    content: [["post", "Social post"], ["script", "Video script"], ["caption", "Caption"], ["article", "Article"], ["summary", "Summary"]]
  };
  function renderCreate(main) {
    main.append(pageHead("Create studio", "Generate images, video jobs, audio, and written content with your configured providers or MCP tools."));
    const provider = providerFor(activeAgent());
    const capabilities = Core.mediaCapabilities(provider);
    const capabilityCard = el("section", "card");
    capabilityCard.append(el("h3", "", `Provider capability · ${provider.name}`));
    const pills = el("div", "row");
    for (const kind of ["image", "video", "audio", "content"]) {
      pills.append(el("span", capabilities[kind] === "unsupported" ? "pill red" : "pill", `${kind}: ${capabilities[kind]}`));
    }
    capabilityCard.append(pills, el("p", "muted", provider.type === "demo"
      ? "Demo media is clearly labeled local test media. Connect a provider in Settings for real generation."
      : provider.type === "ollama"
        ? "Ollama supports text generation here. Image, video, and audio require a compatible media provider or MCP tool."
        : "Video requires a configured video model and a provider endpoint compatible with the video job API documented in the README."));
    main.append(capabilityCard);
    const form = el("section", "card");
    form.append(el("h3", "", "New generation job"));
    const kind = select([["image", "Image"], ["video", "Video"], ["audio", "Audio"], ["content", "Content"]], "image");
    const template = select(MEDIA_TEMPLATES.image, "custom");
    const prompt = textarea(pendingCreatePrompt, "Describe what to create");
    pendingCreatePrompt = "";
    const negative = textarea("", "Negative prompt: elements to avoid");
    const size = select([["1024x1024", "1024 × 1024"], ["1536x1024", "1536 × 1024"], ["1024x1536", "1024 × 1536"], ["1280x720", "1280 × 720"], ["720x1280", "720 × 1280"]], "1024x1024");
    const aspect = select([["1:1", "1:1"], ["16:9", "16:9"], ["9:16", "9:16"], ["4:3", "4:3"], ["3:4", "3:4"]], "1:1");
    const duration = input(5, "number"); duration.min = "1"; duration.max = "120";
    const voice = select([["alloy", "Alloy"], ["aria", "Aria"], ["echo", "Echo"], ["fable", "Fable"], ["onyx", "Onyx"], ["nova", "Nova"], ["shimmer", "Shimmer"]], "alloy");
    const format = select([["png", "PNG"], ["jpeg", "JPEG"], ["webp", "WebP"], ["mp4", "MP4"], ["webm", "WebM"], ["mp3", "MP3"], ["wav", "WAV"], ["markdown", "Markdown"], ["text", "Plain text"]], "png");
    const providerSelect = select(state.providers.map((p) => [p.id, `${p.name} · ${p.type}`]), provider.id);
    kind.addEventListener("change", () => {
      template.replaceChildren();
      for (const [value, label] of MEDIA_TEMPLATES[kind.value]) {
        const option = el("option", "", label); option.value = value; template.append(option);
      }
      format.value = { image: "png", video: "mp4", audio: "mp3", content: "markdown" }[kind.value];
    });
    const grid = el("div", "grid two");
    grid.append(field("Type", kind), field("Template", template), field("Provider", providerSelect), field("Size", size), field("Aspect ratio", aspect), field("Duration (seconds)", duration), field("Voice", voice), field("Format", format));
    form.append(grid, field("Prompt", prompt), field("Negative prompt", negative));
    const actions = el("div", "row");
    actions.append(button("Add to queue & run", "primary-button", () => {
      if (!prompt.value.trim()) { toast("Prompt is required.", "error"); prompt.focus(); return; }
      const job = {
        id: Core.id("media-job"), kind: kind.value, prompt: prompt.value.trim().slice(0, 20000),
        negativePrompt: negative.value.trim().slice(0, 5000), template: template.value,
        size: size.value, aspect: aspect.value, duration: Math.min(120, Math.max(1, Number(duration.value) || 5)),
        voice: voice.value, format: format.value, providerId: providerSelect.value,
        status: "queued", progress: 0, error: "", assetId: "", createdAt: Date.now(), updatedAt: Date.now()
      };
      state.mediaJobs.unshift(job);
      state.mediaJobs = state.mediaJobs.slice(0, Core.LIMITS.mediaJobs);
      save(true); render();
      processMediaQueue();
    }));
    form.append(actions);
    main.append(form);
    const jobsCard = el("section", "card");
    jobsCard.append(el("h3", "", "Job queue and history"));
    if (!state.mediaJobs.length) jobsCard.append(el("p", "muted", "No generation jobs yet."));
    for (const job of state.mediaJobs.slice(0, 100)) {
      const row = el("div", "card");
      row.append(el("strong", "", `${job.kind} · ${job.status}`), el("p", "", job.prompt), el("p", "muted small", `${job.template} · ${job.size} · ${job.aspect} · ${job.format}`));
      const progress = el("div", "progress");
      progress.setAttribute("role", "progressbar"); progress.setAttribute("aria-valuemin", "0");
      progress.setAttribute("aria-valuemax", "100"); progress.setAttribute("aria-valuenow", String(job.progress));
      progress.dataset.jobProgress = job.id;
      const bar = el("span"); bar.style.transform = `scaleX(${Math.min(100, Math.max(0, job.progress)) / 100})`; progress.append(bar);
      row.append(progress);
      if (job.error) row.append(el("p", "muted", job.error));
      const jobActions = el("div", "row");
      if (job.status === "running" && mediaRun && mediaRun.jobId === job.id) jobActions.append(button("Cancel job", "danger-button compact", cancelMediaRun));
      if (["failed", "cancelled"].includes(job.status)) jobActions.append(button("Retry", "secondary-button compact", () => {
        job.status = "queued"; job.progress = 0; job.error = ""; job.updatedAt = Date.now(); save(true); render(); processMediaQueue();
      }));
      if (job.status === "queued") jobActions.append(button("Remove from queue", "secondary-button compact", () => {
        state.mediaJobs = state.mediaJobs.filter((item) => item.id !== job.id); save(true); render();
      }));
      jobActions.append(button("Delete history", "danger-button compact", () => {
        if (mediaRun && mediaRun.jobId === job.id) cancelMediaRun();
        state.mediaJobs = state.mediaJobs.filter((item) => item.id !== job.id); save(true); render();
      }));
      row.append(jobActions);
      jobsCard.append(row);
    }
    main.append(jobsCard);
    main.append(searchBox("gallery", "Search gallery", render));
    const query = (searchTerms.gallery || "").toLowerCase();
    const assets = state.mediaAssets.filter((asset) => !query || `${asset.title} ${asset.prompt} ${asset.kind}`.toLowerCase().includes(query));
    const gallery = el("section", "card");
    gallery.append(el("h3", "", `Gallery / library (${assets.length})`));
    if (!assets.length) gallery.append(el("p", "muted", "Generated media and content will appear here."));
    const page = paged(assets, "gallery");
    const assetGrid = el("div", "grid two");
    for (const asset of page.visible) assetGrid.append(mediaAssetCard(asset));
    gallery.append(assetGrid);
    if (page.hasMore) gallery.append(moreButton("gallery", assets.length));
    main.append(gallery);
  }
  function mediaAssetCard(asset) {
    const card = el("article", "card");
    card.append(el("h3", "", asset.title), el("p", "muted small", `${asset.kind} · ${asset.provider || "Local"} · ${asset.model || ""}${asset.demo ? " · Demo test media" : ""}`), el("p", "", asset.prompt));
    if (asset.kind === "image" && asset.url) {
      const image = el("img");
      image.src = asset.url; image.alt = asset.prompt || asset.title; image.loading = "lazy"; image.decoding = "async";
      image.style.maxWidth = "100%"; image.style.borderRadius = "14px";
      card.append(image);
    } else if (asset.kind === "video" && asset.url) {
      if (asset.mimeType === "image/svg+xml") {
        const image = el("img"); image.src = asset.url; image.alt = asset.prompt; image.loading = "lazy"; image.decoding = "async"; image.style.maxWidth = "100%";
        card.append(image, el("p", "muted", "Animated SVG demo placeholder. Connect a video provider for MP4/WebM generation."));
      } else {
        const video = el("video"); video.src = asset.url; video.controls = true; video.preload = "metadata"; video.style.maxWidth = "100%";
        card.append(video);
      }
    } else if (asset.kind === "audio" && asset.url) {
      const audio = el("audio"); audio.src = asset.url; audio.controls = true; audio.preload = "metadata"; audio.style.width = "100%";
      card.append(audio);
    }
    if (asset.text) card.append(el("pre", "code", asset.text.slice(0, 20000)));
    const actions = el("div", "row");
    actions.append(button("Download / export", "primary-button compact", () => downloadMediaAsset(asset)));
    if (asset.text) actions.append(button("Copy text", "secondary-button compact", async () => {
      try { await navigator.clipboard.writeText(asset.text); toast("Copied.", "success"); }
      catch { toast("Clipboard is unavailable.", "error"); }
    }));
    actions.append(button("Delete", "danger-button compact", () => confirmAction("Delete media", `Delete ${asset.title}?`, "Delete", () => {
      state.mediaAssets = state.mediaAssets.filter((item) => item.id !== asset.id);
      persistedMedia.delete(asset.id);
      mediaStore("readwrite", (store) => store.delete(asset.id)).catch(() => {});
      save(true); render(); toast("Media deleted.", "success");
    })));
    card.append(actions);
    return card;
  }
  function downloadMediaAsset(asset) {
    if (asset.text && !asset.url) {
      download(`${asset.title}.md`, asset.text, "text/markdown");
      return;
    }
    const anchor = el("a");
    anchor.href = asset.url;
    const extension = asset.mimeType && asset.mimeType.includes("/") ? asset.mimeType.split("/")[1].replace("svg+xml", "svg").replace("mpeg", "mp3") : "bin";
    anchor.download = `${asset.title.replace(/[^\w.-]+/g, "-")}.${extension}`;
    anchor.rel = "noopener";
    document.body.append(anchor); anchor.click(); anchor.remove();
  }
  function cancelMediaRun() {
    if (mediaRun) mediaRun.controller.abort(new Error("Cancelled by user."));
  }
  async function processMediaQueue() {
    if (mediaRun || disposed) return;
    const job = [...state.mediaJobs].reverse().find((item) => item.status === "queued");
    if (!job) return;
    const controller = new AbortController();
    const epoch = workspaceEpoch;
    mediaRun = { controller, jobId: job.id };
    job.status = "running"; job.progress = 5; job.error = ""; job.updatedAt = Date.now();
    save(true); if (currentView === "create") render();
    try {
      const asset = await generateMedia(job, controller.signal, (progress) => {
        job.progress = Math.min(95, Math.max(job.progress, progress));
        job.updatedAt = Date.now();
        const bar = document.querySelector(`[data-job-progress="${job.id}"]`);
        if (bar) { bar.setAttribute("aria-valuenow", String(job.progress)); const fill = bar.firstChild; if (fill) fill.style.transform = `scaleX(${Math.min(100, Math.max(0, job.progress)) / 100})`; }
      });
      if (epoch !== workspaceEpoch) return;
      state.mediaAssets.unshift(asset);
      state.mediaAssets = state.mediaAssets.slice(0, Core.LIMITS.mediaAssets);
      await persistMediaAsset(asset);
      job.assetId = asset.id; job.status = "complete"; job.progress = 100;
      state.usage.requests++;
      logActivity("create", `${job.kind} generation completed.`);
      toast("Generation complete.", "success");
    } catch (error) {
      if (epoch !== workspaceEpoch) return;
      job.status = controller.signal.aborted ? "cancelled" : "failed";
      job.error = controller.signal.aborted ? "Cancelled by user." : Core.str(error.message, 1000, "Generation failed.");
      job.progress = controller.signal.aborted ? job.progress : 0;
      logActivity(controller.signal.aborted ? "cancel" : "error", `${job.kind} generation ${job.status}.`);
      toast(job.error, "error");
    } finally {
      if (epoch === workspaceEpoch) {
        job.updatedAt = Date.now();
        mediaRun = null;
        save(true);
        if (currentView === "create") render();
        if (!disposed) processMediaQueue();
      }
    }
  }
  function demoSvg(job, animated = false) {
    const escape = (value) => value.replace(/[<>&"]/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[char]));
    const prompt = escape(job.prompt.slice(0, 90));
    const animation = animated ? '<circle cx="512" cy="300" r="90" fill="#d90429"><animate attributeName="r" values="70;120;70" dur="2s" repeatCount="indefinite"/></circle>' : '<circle cx="512" cy="300" r="110" fill="#d90429"/>';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3d67b"/><stop offset="1" stop-color="#8a6d1d"/></linearGradient></defs><rect width="1024" height="1024" fill="#0b0b0f"/><rect x="70" y="70" width="884" height="884" rx="70" fill="none" stroke="url(#g)" stroke-width="28"/>${animation}<text x="512" y="560" text-anchor="middle" fill="#f3d67b" font-family="Arial" font-size="54" font-weight="700">AgentForge Demo</text><text x="512" y="640" text-anchor="middle" fill="#ffffff" font-family="Arial" font-size="34">${prompt}</text><text x="512" y="720" text-anchor="middle" fill="#b8b2a4" font-family="Arial" font-size="28">Local test placeholder — not AI-generated media</text></svg>`;
    return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  }
  function demoWavDataUrl() {
    const sampleRate = 22050, seconds = 2, samples = sampleRate * seconds;
    const buffer = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(buffer);
    const write = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
    write(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); write(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); write(36, "data");
    view.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) {
      const envelope = Math.min(1, i / 2000, (samples - i) / 2000);
      view.setInt16(44 + i * 2, Math.sin(2 * Math.PI * 440 * i / sampleRate) * 9000 * envelope, true);
    }
    let binary = "";
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return `data:audio/wav;base64,${btoa(binary)}`;
  }
  async function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read generated media."));
      reader.readAsDataURL(blob);
    });
  }
  async function fetchGeneratedMedia(url, kind, signal, headers = {}) {
    const safeUrl = Core.validHttpUrl(url, false);
    if (!safeUrl) throw new Error("Provider returned an unsafe media URL.");
    const { response, blob } = await fetchAndRead(safeUrl, { headers }, 120000, signal, Core.LIMITS.mediaBytes, true);
    if (!response.ok) throw new Error(`Media download returned HTTP ${response.status}.`);
    const mimeType = Core.validateMediaResponse(kind, blob.type || response.headers.get("content-type"), blob.size);
    return { url: await blobToDataUrl(blob), mimeType };
  }
  async function generateMedia(job, signal, onProgress) {
    const provider = state.providers.find((item) => item.id === job.providerId) || providerFor(activeAgent());
    const capability = Core.mediaCapabilities(provider)[job.kind];
    if (capability === "unsupported") throw new Error(`${provider.name} does not support ${job.kind} generation. Choose another provider or an MCP tool.`);
    if (capability === "setup-required") throw new Error("Video generation setup required: add a video model to an OpenAI-compatible provider in Settings.");
    onProgress(20);
    const baseAsset = {
      id: Core.id("media-asset"), kind: job.kind,
      title: `${job.kind[0].toUpperCase()}${job.kind.slice(1)} · ${job.prompt.slice(0, 60)}`,
      prompt: job.prompt, provider: provider.name, demo: provider.type === "demo", createdAt: Date.now()
    };
    if (job.kind === "content") {
      const agent = activeAgent();
      const templateInstruction = {
        post: "Write a clear social media post.", script: "Write a structured video script with scenes and narration.",
        caption: "Write a concise caption with relevant hashtags.", article: "Write a structured article.",
        summary: "Write a clear summary with key points."
      }[job.template] || "Write the requested content.";
      const prompt = `${templateInstruction}\n\nTopic or source:\n${job.prompt}\n\nAvoid: ${job.negativePrompt || "exaggeration and unsupported claims"}`;
      const text = provider.type === "demo"
        ? `Demo content draft\n\n${job.prompt}\n\nConnect a text provider for model-generated content. This local draft is clearly labeled and is not presented as AI-generated final copy.`
        : await runProvider({ ...agent, providerId: provider.id }, { messages: [{ role: "user", content: prompt }] }, prompt, signal, () => {});
      onProgress(90);
      return { ...baseAsset, text, url: "", mimeType: "text/markdown", model: provider.model };
    }
    if (provider.type === "demo") {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 500);
        signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason || new Error("Cancelled.")); }, { once: true });
      });
      onProgress(90);
      if (job.kind === "audio") return { ...baseAsset, url: demoWavDataUrl(), text: "", mimeType: "audio/wav", model: "local-test-tone" };
      return { ...baseAsset, url: demoSvg(job, job.kind === "video"), text: "", mimeType: "image/svg+xml", model: "local-test-placeholder" };
    }
    if (!provider.baseUrl) throw new Error("Provider URL is missing or unsafe.");
    const headers = { "Content-Type": "application/json" };
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    if (job.kind === "image") {
      const { response, text } = await fetchAndRead(`${provider.baseUrl}/images/generations`, {
        method: "POST", headers,
        body: JSON.stringify({ model: provider.imageModel, prompt: job.negativePrompt ? `${job.prompt}\nAvoid: ${job.negativePrompt}` : job.prompt, size: job.size, response_format: "b64_json" })
      }, provider.timeoutMs, signal, Core.LIMITS.mediaBytes * 1.5);
      const data = parseProviderJsonText(response, text, "image");
      const item = data.data && data.data[0];
      if (!item) throw new Error("Image provider returned no image.");
      if (item.b64_json) {
        const mimeType = job.format === "jpeg" ? "image/jpeg" : job.format === "webp" ? "image/webp" : "image/png";
        const url = `data:${mimeType};base64,${item.b64_json}`;
        if (!Core.validMediaUrl(url)) throw new Error("Image provider returned invalid or oversized image data.");
        return { ...baseAsset, url, text: "", mimeType, model: provider.imageModel };
      }
      const media = await fetchGeneratedMedia(item.url, "image", signal);
      return { ...baseAsset, ...media, text: "", model: provider.imageModel };
    }
    if (job.kind === "audio") {
      const { response, blob } = await fetchAndRead(`${provider.baseUrl}/audio/speech`, {
        method: "POST", headers,
        body: JSON.stringify({ model: provider.audioModel, voice: job.voice, input: job.prompt, response_format: job.format === "wav" ? "wav" : "mp3" })
      }, provider.timeoutMs, signal, Core.LIMITS.mediaBytes, true);
      if (!response.ok) throw new Error(`Audio provider returned HTTP ${response.status}.`);
      const mimeType = Core.validateMediaResponse("audio", blob.type || response.headers.get("content-type"), blob.size);
      return { ...baseAsset, url: await blobToDataUrl(blob), text: "", mimeType, model: provider.audioModel };
    }
    if (job.kind === "video") {
      const { response, text } = await fetchAndRead(`${provider.baseUrl}/videos/generations`, {
        method: "POST", headers,
        body: JSON.stringify({ model: provider.videoModel, prompt: job.prompt, negative_prompt: job.negativePrompt, aspect_ratio: job.aspect, duration: job.duration, size: job.size })
      }, provider.timeoutMs, signal, 1024 * 1024);
      const data = parseProviderJsonText(response, text, "video");
      const item = data.data && data.data[0] || data;
      const url = item.url || item.video_url || item.output_url;
      if (!url) throw new Error("Video provider did not return a downloadable video URL. Asynchronous provider-specific polling is not supported by this endpoint.");
      const media = await fetchGeneratedMedia(url, "video", signal);
      return { ...baseAsset, ...media, text: "", model: provider.videoModel };
    }
    throw new Error("Unsupported generation type.");
  }
  function parseProviderJsonText(response, text, kind) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`${kind} provider returned invalid JSON.`); }
    if (!response.ok) throw new Error(Core.redactCodeSecrets(Core.str(data.error && data.error.message, 1000, `${kind} provider returned HTTP ${response.status}.`)));
    if (!data || typeof data !== "object") throw new Error(`${kind} provider returned invalid data.`);
    return data;
  }

  const PROMPT_TEMPLATES = [
    { title: "Explain clearly", category: "Learning", tags: ["explain"], body: "Explain {{topic}} clearly for a {{level}} learner. Include examples, common mistakes, and a short summary.", template: true },
    { title: "Code review", category: "Code", tags: ["review", "debug"], body: "Review this code for correctness, security, performance, and edge cases. Suggest tested fixes.\n\n{{code}}", template: true },
    { title: "Research brief", category: "Research", tags: ["research"], body: "Research {{question}}. Separate verified facts from assumptions, compare sources, and state confidence.", template: true },
    { title: "Image prompt", category: "Create", tags: ["image"], body: "Create an image of {{subject}}, {{style}}, {{lighting}}, {{composition}}. Avoid text, distortion, and clutter.", template: true },
    { title: "Video script", category: "Create", tags: ["video", "script"], body: "Write a {{duration}}-second video script about {{topic}} with hook, scenes, narration, and call to action.", template: true },
    { title: "Social post", category: "Content", tags: ["social"], body: "Write a clear social media post about {{topic}} for {{audience}}. Keep it factual and engaging.", template: true }
  ];
  let pendingCreatePrompt = "";
  function renderPrompts(main) {
    main.append(pageHead("Prompt library", "Save, organize, reuse, import, and export prompts. Prompt storage works offline; generation uses your configured APIs or MCP endpoints.", [
      button("New prompt", "primary-button", () => { if (!atLimit(state.prompts, Core.LIMITS.prompts, "Prompt")) editPrompt(null); }),
      button("Export prompts", "secondary-button", () => download("agentforge-prompts.json", JSON.stringify(Core.exportPrompts(state.prompts), null, 2))),
      button("Import prompts", "secondary-button", importPrompts)
    ]));
    const controls = el("section", "card");
    const categories = [...new Set([...state.prompts.map((p) => p.category), ...PROMPT_TEMPLATES.map((p) => p.category)])].sort();
    const category = select([["", "All categories"], ...categories.map((name) => [name, name])], searchTerms.promptCategory || "");
    const favorites = checkbox("Favorites only", Boolean(searchTerms.promptFavorites));
    category.addEventListener("change", () => { searchTerms.promptCategory = category.value; render(); });
    favorites.box.addEventListener("change", () => { searchTerms.promptFavorites = favorites.box.checked; render(); });
    controls.append(searchBox("prompts", "Search prompts, tags, categories", render), field("Category", category), favorites.label);
    main.append(controls);
    const templates = el("section", "card");
    templates.append(el("h3", "", "Templates"));
    const templateGrid = el("div", "grid three");
    for (const template of PROMPT_TEMPLATES) {
      const card = el("article", "card");
      card.append(el("strong", "", template.title), el("p", "muted", template.category), el("p", "", template.body));
      const actions = el("div", "row");
      actions.append(
        button("Use", "primary-button compact", () => usePrompt({ ...template, id: "template" }, "chat")),
        button("Save copy", "secondary-button compact", () => {
          state.prompts.unshift({ ...template, id: Core.id("prompt"), favorite: false, useCount: 0, createdAt: Date.now(), updatedAt: Date.now() });
          save(true); render(); toast("Template saved to library.", "success");
        })
      );
      card.append(actions);
      templateGrid.append(card);
    }
    templates.append(templateGrid);
    main.append(templates);
    const results = Core.searchPrompts(state.prompts, searchTerms.prompts || "", searchTerms.promptCategory || "", Boolean(searchTerms.promptFavorites));
    const library = el("section", "card");
    library.append(el("h3", "", `Saved prompts (${results.length})`));
    if (!results.length) library.append(el("p", "muted", "No saved prompts match. Create one or save a template."));
    const page = paged(results, "prompts");
    const grid = el("div", "grid two");
    for (const prompt of page.visible) {
      const card = el("article", "card");
      card.append(el("h3", "", prompt.title), el("p", "muted small", `${prompt.category} · Used ${prompt.useCount} times`), el("p", "", prompt.body));
      const pills = el("div", "row");
      if (prompt.favorite) pills.append(el("span", "pill red", "Favorite"));
      for (const tag of prompt.tags) pills.append(el("span", "pill", tag));
      for (const variable of Core.promptVariables(prompt.body)) pills.append(el("span", "pill", `{{${variable}}}`));
      const actions = el("div", "row");
      actions.append(
        button("Use in chat", "primary-button compact", () => usePrompt(prompt, "chat")),
        button("Use in Create", "secondary-button compact", () => usePrompt(prompt, "create")),
        button("Use as agent instructions", "secondary-button compact", () => usePrompt(prompt, "agent")),
        button(prompt.favorite ? "Unfavorite" : "Favorite", "secondary-button compact", () => { prompt.favorite = !prompt.favorite; prompt.updatedAt = Date.now(); save(true); render(); }),
        button("Edit", "secondary-button compact", () => editPrompt(prompt)),
        button("Duplicate", "secondary-button compact", () => {
          state.prompts.unshift({ ...prompt, id: Core.id("prompt"), title: `${prompt.title} copy`.slice(0, 200), useCount: 0, createdAt: Date.now(), updatedAt: Date.now() });
          save(true); render(); toast("Prompt duplicated.", "success");
        }),
        button("Delete", "danger-button compact", () => confirmAction("Delete prompt", `Delete ${prompt.title}?`, "Delete", () => {
          state.prompts = state.prompts.filter((item) => item.id !== prompt.id); save(true); render(); toast("Prompt deleted.", "success");
        }))
      );
      card.append(pills, actions);
      grid.append(card);
    }
    library.append(grid);
    if (page.hasMore) library.append(moreButton("prompts", results.length));
    main.append(library);
    if (state.promptHistory.length) {
      const historyCard = el("section", "card");
      historyCard.append(el("h3", "", "Recent prompt use"));
      for (const item of state.promptHistory.slice(0, 50)) {
        const row = el("div", "row between");
        row.append(el("span", "", `${item.title} → ${item.target}`), el("span", "muted small", new Date(item.createdAt).toLocaleString("en-GB")));
        historyCard.append(row);
      }
      historyCard.append(button("Clear history", "danger-button compact", () => confirmAction("Clear prompt history", "Clear recent prompt-use history?", "Clear", () => { state.promptHistory = []; save(true); render(); })));
      main.append(historyCard);
    }
  }
  function editPrompt(existing) {
    const draftKey = `agentforge.prompt-draft.${existing ? existing.id : "new"}`;
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(draftKey) || "null"); } catch { draft = null; }
    if (draft && (typeof draft !== "object" || Array.isArray(draft))) draft = null;
    if (draft) {
      draft = {
        title: Core.str(draft.title, 200), body: Core.str(draft.body, 50000),
        category: Core.str(draft.category, 80, "General") || "General",
        tags: Array.isArray(draft.tags) ? draft.tags.map((tag) => Core.str(tag, 60)).filter(Boolean).slice(0, 20) : [],
        favorite: draft.favorite === true
      };
    }
    const initialValue = draft || existing || { title: "", body: "", category: "General", tags: [], favorite: false };
    const content = el("div");
    const title = input(initialValue.title || "", "text", "Prompt title");
    const body = textarea(initialValue.body || "", "Prompt text. Use {{variable}} placeholders.");
    body.rows = 12;
    const category = input(initialValue.category || "General", "text", "Category");
    const tags = input((initialValue.tags || []).join(", "), "text", "Tags, separated by commas");
    const favorite = checkbox("Favorite", Boolean(initialValue.favorite));
    content.append(field("Title", title), field("Prompt", body), field("Category", category), field("Tags", tags), favorite.label, el("p", "muted small", "Draft autosaves locally while you type."));
    const snapshot = () => JSON.stringify([title.value, body.value, category.value, tags.value, favorite.box.checked]);
    const initial = snapshot();
    let autosaveTimer = 0;
    const autosave = () => {
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(() => {
        try { localStorage.setItem(draftKey, JSON.stringify({ title: title.value, body: body.value, category: category.value, tags: tags.value.split(",").map((tag) => tag.trim()).filter(Boolean), favorite: favorite.box.checked })); } catch { /* Best effort. */ }
      }, 200);
    };
    for (const control of [title, body, category, tags]) control.addEventListener("input", autosave);
    favorite.box.addEventListener("change", autosave);
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save prompt", "primary-button", () => {
      if (!title.value.trim() || !body.value.trim()) { toast("Title and prompt text are required.", "error"); return; }
      clearTimeout(autosaveTimer);
      const value = {
        id: existing ? existing.id : Core.id("prompt"), title: title.value.trim().slice(0, 200),
        body: body.value.trim().slice(0, 50000), category: category.value.trim().slice(0, 80) || "General",
        tags: tags.value.split(",").map((tag) => tag.trim().slice(0, 60)).filter(Boolean).slice(0, 20),
        favorite: favorite.box.checked, template: false,
        useCount: existing ? existing.useCount : 0,
        createdAt: existing ? existing.createdAt : Date.now(), updatedAt: Date.now()
      };
      if (existing) Object.assign(existing, value); else state.prompts.unshift(value);
      try { localStorage.removeItem(draftKey); } catch { /* Ignore unavailable storage. */ }
      logActivity("prompt", `${existing ? "Updated" : "Saved"} prompt ${value.title}.`);
      save(true); closeModal(true); render(); toast("Prompt saved.", "success");
    }));
    content.append(row);
    let savedPrompt = false;
    const saveButton = row.lastChild;
    saveButton.addEventListener("click", () => { savedPrompt = true; });
    openModal(existing ? "Edit prompt" : "New prompt", content, {
      isDirty: () => snapshot() !== initial,
      onClose: () => {
        clearTimeout(autosaveTimer);
        if (!savedPrompt) {
          try { localStorage.removeItem(draftKey); } catch { /* Ignore unavailable storage. */ }
        }
      }
    });
  }
  function usePrompt(prompt, target) {
    const variables = Core.promptVariables(prompt.body);
    const finish = (values) => {
      const filled = Core.fillPrompt(prompt.body, values);
      const saved = state.prompts.find((item) => item.id === prompt.id);
      if (saved) { saved.useCount++; saved.updatedAt = Date.now(); }
      state.promptHistory.unshift({ id: Core.id("prompt-use"), promptId: prompt.id, title: prompt.title, target, createdAt: Date.now() });
      state.promptHistory = state.promptHistory.slice(0, Core.LIMITS.promptHistory);
      logActivity("prompt", `Used prompt ${prompt.title} in ${target}.`);
      save(true);
      if (target === "create") {
        pendingCreatePrompt = filled;
        navigate("create");
        toast("Prompt loaded into Create studio.", "success");
      } else if (target === "agent") {
        const agent = activeAgent();
        confirmAction("Replace agent instructions", `Replace ${agent.name} instructions with this prompt? The current instructions will be overwritten.`, "Replace", () => {
          agent.instructions = filled.slice(0, 20000);
          save(true); navigate("agents"); toast(`Prompt applied to ${agent.name} instructions.`, "success");
        });
      } else {
        try { localStorage.setItem(DRAFT_KEY, filled.slice(0, 20000)); } catch { /* Best effort. */ }
        navigate("chat");
        toast("Prompt loaded into chat draft.", "success");
      }
    };
    if (!variables.length) { finish({}); return; }
    const content = el("div");
    const controls = new Map();
    for (const variable of variables) {
      const control = textarea("", variable);
      control.rows = 2;
      controls.set(variable, control);
      content.append(field(variable, control));
    }
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Use prompt", "primary-button", () => {
      const values = {};
      for (const [name, control] of controls) values[name] = control.value;
      closeModal(true);
      finish(values);
    }));
    content.append(row);
    openModal(`Use ${prompt.title}`, content, { subtitle: "Fill variables. Empty variables remain as placeholders." });
  }
  function importPrompts() {
    const picker = input("", "file");
    picker.accept = ".json,application/json";
    picker.addEventListener("change", async () => {
      const file = picker.files && picker.files[0];
      if (!file) return;
      if (file.size > Core.LIMITS.importBytes) { toast("Prompt import file is too large.", "error"); return; }
      try {
        const imported = Core.parsePromptImport(await file.text());
        if (!imported.length) { toast("No valid prompts found.", "error"); return; }
        confirmAction("Import prompts", `Import ${imported.length} prompts into the library? Existing prompts will be kept.`, "Import", () => {
          state.prompts = [...imported, ...state.prompts].slice(0, Core.LIMITS.prompts);
          logActivity("prompt", `Imported ${imported.length} prompts.`);
          save(true); render(); toast("Prompts imported.", "success");
        });
      } catch (error) { toast(error.message, "error"); }
    });
    picker.click();
  }

  /* Code Studio */
  function activeCodeProject() {
    let project = state.codeProjects.find((item) => item.id === state.settings.activeCodeProjectId) || state.codeProjects[0];
    if (!project) { project = Core.codeProjectTemplate("web"); state.codeProjects = [project]; }
    state.settings.activeCodeProjectId = project.id;
    return project;
  }
  function activeCodeFile(project = activeCodeProject()) {
    return project.files.find((file) => file.id === project.activeFileId) || project.files[0] || null;
  }
  function codeDirtyFiles(project = activeCodeProject()) {
    return project ? project.files.filter((file) => file.draft !== file.content) : [];
  }
  function saveAllCodeFiles() {
    const project = activeCodeProject();
    for (const file of project.files) { file.content = file.draft; file.updatedAt = Date.now(); }
    project.updatedAt = Date.now(); save(true);
  }
  function discardCodeDrafts() {
    const project = activeCodeProject();
    for (const file of project.files) file.draft = file.content;
    codeUi.proposal = null; save(true);
  }
  function codeCheckpoint(label) {
    const project = activeCodeProject();
    project.checkpoints.unshift({ id: Core.id("checkpoint"), label: Core.str(label, 200, "Checkpoint"),
      createdAt: Date.now(), files: project.files.filter((f) => !Core.isSecretCodePath(f.path)).map((f) => ({ path: f.path, content: f.draft })) });
    project.checkpoints = project.checkpoints.slice(0, Core.LIMITS.codeCheckpoints);
  }
  function codeLog(kind, message) {
    const project = activeCodeProject();
    project.log.unshift({ id: Core.id("code-log"), kind, message: Core.str(message, 20000), createdAt: Date.now() });
    project.log = project.log.slice(0, Core.LIMITS.codeLog);
  }
  function openCodeFile(fileId, panel = "editor") {
    const project = activeCodeProject();
    if (!project.files.some((file) => file.id === fileId)) return;
    if (!project.openFileIds.includes(fileId)) project.openFileIds.push(fileId);
    project.openFileIds = project.openFileIds.slice(-Core.LIMITS.codeOpenTabs);
    project.activeFileId = fileId; codeUi.panel = panel; save(); render();
  }
  function closeCodeTab(fileId) {
    const project = activeCodeProject(); const file = project.files.find((item) => item.id === fileId);
    const close = () => {
      project.openFileIds = project.openFileIds.filter((id) => id !== fileId);
      if (project.activeFileId === fileId) project.activeFileId = project.openFileIds[project.openFileIds.length - 1] || (project.files[0] && project.files[0].id) || "";
      save(true); render();
    };
    if (file && file.draft !== file.content) {
      showChoice("Unsaved file", `${file.path} has unsaved changes.`, [
        ["Stay", "primary-button", () => {}],
        ["Discard & close", "danger-button", () => { file.draft = file.content; close(); }],
        ["Save & close", "secondary-button", () => { file.content = file.draft; close(); }]
      ]);
    } else close();
  }
  function quickOpenCodeFile() {
    const project = activeCodeProject(); const content = el("div");
    const search = input("", "search", "Type a file path"); search.setAttribute("aria-label", "Quick open file");
    const list = el("div", "code-quick-list");
    const draw = () => {
      list.replaceChildren();
      const query = search.value.toLowerCase();
      for (const file of project.files.filter((item) => item.path.toLowerCase().includes(query)).slice(0, 100)) {
        list.append(button(file.path, "list-item", () => { closeModal(true); openCodeFile(file.id); }));
      }
      if (!list.children.length) list.append(el("p", "muted", "No matching files."));
    };
    search.addEventListener("input", draw); content.append(search, list); draw();
    openModal("Quick open", content, { subtitle: "Ctrl/Cmd+P" });
  }
  function codeProjectModal(existing = null) {
    const content = el("div");
    const name = input(existing ? existing.name : "", "text", "Project name");
    const description = textarea(existing ? existing.description : "", "Short factual description");
    const template = select([["web","Web app"],["node","Node service"],["python","Python tool"],["blank","Blank project"]], "web");
    content.append(field("Name", name), field("Description", description));
    if (!existing) content.append(field("Template", template));
    const snapshot = () => JSON.stringify([name.value, description.value, template.value]); const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button(existing ? "Save project" : "Create project", "primary-button", () => {
      if (!name.value.trim()) { toast("Project name is required.", "error"); return; }
      if (existing) { existing.name = name.value.trim().slice(0,120); existing.description = description.value.slice(0,1000); existing.updatedAt = Date.now(); }
      else {
        if (state.codeProjects.length >= Core.LIMITS.codeProjects) { toast("Project limit reached. Export and delete an old project first.", "error"); return; }
        const project = Core.codeProjectTemplate(template.value);
        project.name = name.value.trim().slice(0,120); project.description = description.value.slice(0,1000);
        state.codeProjects.unshift(project); state.settings.activeCodeProjectId = project.id;
      }
      save(true); closeModal(true); render(); toast("Project saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit project" : "New code project", content, { isDirty: () => snapshot() !== initial });
  }
  function codeFileModal(existing = null, duplicate = false) {
    const project = activeCodeProject(); const content = el("div");
    const path = input(existing ? (duplicate ? existing.path.replace(/(\.[^.]+)?$/, "-copy$1") : existing.path) : "src/new-file.js", "text", "src/example.js");
    const initialContent = textarea(existing && duplicate ? existing.draft : "", "Initial file content (optional)");
    content.append(field("Path", path, "Use a relative text-file path. Parent traversal and secret files are rejected."), field("Content", initialContent));
    const snapshot = () => JSON.stringify([path.value, initialContent.value]); const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button(existing && !duplicate ? "Rename file" : "Create file", "primary-button", () => {
      const cleanPath = Core.normalizeCodePath(path.value);
      if (!cleanPath || !Core.isCodeTextPath(cleanPath)) { toast("Enter a supported relative text-file path.", "error"); return; }
      if (Core.isSecretCodePath(cleanPath)) { toast("Secret files cannot be created or imported into Code Studio.", "error"); return; }
      if (project.files.some((file) => file.path.toLowerCase() === cleanPath.toLowerCase() && (!existing || duplicate || file.id !== existing.id))) { toast("A file with that path already exists.", "error"); return; }
      codeCheckpoint(existing && !duplicate ? `Before renaming ${existing.path}` : `Before creating ${cleanPath}`);
      if (existing && !duplicate) { existing.path = cleanPath; existing.language = Core.codeLanguage(cleanPath); }
      else {
        const file = Core.normalizeCodeFile({ path: cleanPath, content: initialContent.value, draft: initialContent.value });
        project.files.push(file); project.files.sort((a,b) => a.path.localeCompare(b.path));
        project.activeFileId = file.id; if (!project.openFileIds.includes(file.id)) project.openFileIds.push(file.id);
      }
      project.updatedAt = Date.now(); save(true); closeModal(true); render(); toast("File saved.", "success");
    }));
    content.append(row);
    openModal(existing && !duplicate ? "Rename file" : duplicate ? "Duplicate file" : "New file", content, { isDirty: () => snapshot() !== initial });
  }
  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob); const anchor = el("a");
    anchor.href = url; anchor.download = filename.replace(/[^\w.-]+/g, "-").slice(0,120) || "agentforge-project.zip";
    document.body.append(anchor); anchor.click(); anchor.remove();
    objectUrls.add(url);
    const timer = setTimeout(() => { downloadTimers.delete(timer); objectUrls.delete(url); URL.revokeObjectURL(url); }, 1000);
    downloadTimers.add(timer);
  }
  function addImportedCodeProject(project) {
    if (state.codeProjects.length >= Core.LIMITS.codeProjects) throw new Error("Project limit reached. Export and delete an old project first.");
    state.codeProjects.unshift(project); state.settings.activeCodeProjectId = project.id;
    logActivity("code", `Imported code project ${project.name} with ${project.files.length} files.`);
    save(true); codeUi.panel = "editor"; render(); toast(`Imported ${project.files.length} files.`, "success");
  }
  function importCodeFiles() {
    const picker = input("", "file"); picker.multiple = true;
    picker.accept = ".js,.mjs,.ts,.tsx,.jsx,.json,.html,.css,.md,.txt,.py,.java,.kt,.c,.cpp,.cs,.go,.rs,.php,.rb,.swift,.sh,.yml,.yaml,.toml,.xml,.sql,.vue,.svelte";
    picker.addEventListener("change", async () => {
      const files = [...(picker.files || [])].slice(0, Core.LIMITS.codeFilesPerProject); if (!files.length) return;
      try {
        const imported = []; const seenPaths = new Set(); let totalChars = 0; let skipped = 0;
        for (const file of files) {
          const path = Core.normalizeCodePath(file.webkitRelativePath || file.name);
          if (!path || seenPaths.has(path.toLowerCase()) || !Core.isCodeTextPath(path) || Core.isSecretCodePath(path) || file.size > Core.LIMITS.codeFileChars) { skipped++; continue; }
          if (totalChars + file.size > Core.LIMITS.codeProjectChars) { skipped++; continue; }
          const text = await file.text(); if (text.includes("\0")) { skipped++; continue; }
          seenPaths.add(path.toLowerCase()); totalChars += text.length * 2;
          imported.push({ path, content: text, draft: text });
        }
        if (skipped) toast(`${skipped} file(s) skipped: unsupported, secret, duplicate, or over size limits.`, "info");
        const project = Core.normalizeCodeProject({ name: "Imported Files", source: "import", files: imported });
        if (!project || !project.files.length) throw new Error("No supported text files were found.");
        addImportedCodeProject(project);
      } catch (error) { toast(error.message, "error"); }
    });
    picker.click();
  }
  function importCodeBundle() {
    const picker = input("", "file"); picker.accept = ".json,.zip,application/json,application/zip";
    picker.addEventListener("change", async () => {
      const file = picker.files && picker.files[0]; if (!file) return;
      if (file.size > Core.LIMITS.importBytes) { toast("Project import is too large.", "error"); return; }
      try {
        const project = file.name.toLowerCase().endsWith(".zip")
          ? await Core.parseZipProject(await file.arrayBuffer(), file.name.replace(/\.zip$/i, ""))
          : Core.parseCodeProjectImport(await file.text());
        addImportedCodeProject(project);
      } catch (error) { toast(error.message, "error"); }
    });
    picker.click();
  }
  function githubImportModal() {
    const content = el("div");
    const url = input("", "url", "https://github.com/owner/repository");
    const status = el("p", "muted", "Public repositories only. Import is read-only, text files only, secret paths excluded, and size-capped.");
    content.append(field("Public GitHub repository URL", url), status);
    const row = el("div", "row");
    const runImport = async (parsed, replaceProjectId = "") => {
      if (codeRun) { toast("Another code operation is already running.", "error"); return; }
      const controller = new AbortController(); codeRun = { controller, kind: "github-import" };
      const epoch = workspaceEpoch;
      status.textContent = "Reading repository tree…";
      try {
        const treeResult = await fetchAndRead(parsed.apiTreeUrl, { headers: { Accept: "application/vnd.github+json" } }, 60000, controller.signal, 8 * 1024 * 1024);
        let treeData; try { treeData = JSON.parse(treeResult.text); } catch { throw new Error("GitHub returned invalid JSON."); }
        if (!treeResult.response.ok) throw new Error(Core.str(treeData.message, 500, `GitHub returned HTTP ${treeResult.response.status}.`));
        if (treeData.truncated) status.textContent = "Repository tree was truncated by GitHub; importing the safe subset returned.";
        const selected = Core.selectGitHubTree(treeData.tree, parsed.path);
        if (!selected.length) throw new Error("No supported text files were found within the safety limits.");
        const files = new Array(selected.length).fill(null);
        let nextIndex = 0; let completed = 0; let skipped = 0;
        const worker = async () => {
          for (;;) {
            const index = nextIndex++;
            if (index >= selected.length) return;
            const item = selected[index];
            const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/${parsed.branch.split("/").map(encodeURIComponent).join("/")}/${item.sourcePath.split("/").map(encodeURIComponent).join("/")}`;
            try {
              const result = await fetchAndRead(rawUrl, {}, 30000, controller.signal, Core.LIMITS.codeFileChars);
              if (!result.response.ok || result.text.includes("\0")) { skipped++; }
              else files[index] = { path: item.path, content: result.text, draft: result.text };
            } catch (error) {
              if (controller.signal.aborted) throw error;
              skipped++;
            }
            completed++;
            status.textContent = `Importing ${completed} of ${selected.length} files…`;
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, selected.length) }, worker));
        if (epoch !== workspaceEpoch) return;
        const project = Core.normalizeCodeProject({ name: parsed.repo, description: `Imported read-only from ${parsed.owner}/${parsed.repo}.`,
          source: "github", sourceUrl: `https://github.com/${parsed.owner}/${parsed.repo}`, files: files.filter(Boolean) });
        if (!project || !project.files.length) throw new Error("Repository files could not be imported.");
        closeModal(true);
        if (replaceProjectId) {
          const existingIndex = state.codeProjects.findIndex((item) => item.id === replaceProjectId);
          if (existingIndex >= 0) {
            project.id = replaceProjectId;
            state.codeProjects[existingIndex] = project;
            state.settings.activeCodeProjectId = project.id;
            codeUi.proposal = null; codeUi.undoStack = []; codeUi.redoStack = [];
            logActivity("code", `Re-imported code project ${project.name} with ${project.files.length} files.`);
            save(true); codeUi.panel = "editor"; render();
            toast(`Re-imported ${project.files.length} files${skipped ? `; ${skipped} skipped` : ""}.`, "success");
            return;
          }
        }
        addImportedCodeProject(project);
        if (skipped) toast(`${skipped} file(s) were skipped during GitHub import.`, "info");
      } catch (error) {
        status.textContent = controller.signal.aborted ? "Import cancelled." : `Import failed: ${error.message}`;
        toast(status.textContent, "error");
      } finally { codeRun = null; }
    };
    row.append(button("Cancel", "secondary-button", () => { if (codeRun) codeRun.controller.abort(); closeModal(); }),
      button("Import repository", "primary-button", () => {
        let parsed; try { parsed = Core.parseGitHubRepoUrl(url.value.trim()); } catch (error) { toast(error.message, "error"); return; }
        const sourceUrl = `https://github.com/${parsed.owner}/${parsed.repo}`;
        const existing = state.codeProjects.find((item) => item.sourceUrl === sourceUrl);
        if (existing) {
          showChoice("Repository already imported", `${existing.name} was already imported from this repository. Replace it with a fresh import, import a separate copy, or cancel.`, [
            ["Cancel", "secondary-button", () => {}],
            ["Import copy", "secondary-button", () => runImport(parsed)],
            ["Replace existing", "primary-button", () => runImport(parsed, existing.id)]
          ], true);
        } else runImport(parsed);
      }));
    content.append(row);
    openModal("Import from GitHub", content, { subtitle: "Read-only public repository import" });
  }
  function syntaxPreview(file) {
    const pre = el("pre", "code-syntax"); pre.setAttribute("aria-label", `Syntax preview for ${file.path}`);
    const source = file.draft.slice(0, 40000);
    const pattern = /(\/\/.*$|#.*$|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|return|if|else|for|while|class|import|from|export|async|await|new|def|public|private|static|void|int|fn|func|package|using|try|catch|throw)\b|\b(\d+(?:\.\d+)?)\b/gm;
    let last = 0; let match; let count = 0;
    while ((match = pattern.exec(source)) && count++ < 1500) {
      if (match.index > last) pre.append(document.createTextNode(source.slice(last, match.index)));
      const kind = match[1] ? "comment" : match[2] ? "string" : match[3] ? "keyword" : "number";
      pre.append(el("span", `syntax-${kind}`, match[0])); last = match.index + match[0].length;
    }
    pre.append(document.createTextNode(source.slice(last)));
    if (file.draft.length > source.length) pre.append(el("span", "syntax-comment", "\n… preview truncated for performance …"));
    return pre;
  }
  function renderCodeTree(container, project) {
    const filter = input(codeUi.filter, "search", "Filter files"); filter.setAttribute("aria-label", "Filter project files");
    let timer = 0;
    filter.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { codeUi.filter = filter.value; codeUi.treeLimit = 200; render(); const next = $("[data-code-filter]"); if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); } }, 120); });
    filter.dataset.codeFilter = "true"; container.append(filter);
    const query = codeUi.filter.toLowerCase();
    const files = project.files.filter((file) => !query || file.path.toLowerCase().includes(query));
    const tree = el("div", "code-tree"); tree.setAttribute("role", "tree"); tree.setAttribute("aria-label", "Project files");
    const folders = new Map();
    for (const file of files.slice(0, codeUi.treeLimit)) {
      const folder = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "Root";
      if (!folders.has(folder)) folders.set(folder, []); folders.get(folder).push(file);
    }
    for (const [folder, folderFiles] of folders) {
      const collapsed = codeUi.collapsedFolders.has(folder) && !query;
      const folderButton = button(`${collapsed ? "▸" : "▾"} ${folder}`, "code-folder", () => {
        if (codeUi.collapsedFolders.has(folder)) codeUi.collapsedFolders.delete(folder); else codeUi.collapsedFolders.add(folder); render();
      });
      folderButton.setAttribute("aria-expanded", String(!collapsed)); tree.append(folderButton);
      if (!collapsed) for (const file of folderFiles) {
        const item = button("", "code-file", () => openCodeFile(file.id));
        item.setAttribute("role", "treeitem");
        if (file.id === project.activeFileId) item.setAttribute("aria-current", "true");
        item.append(el("span", "code-file-name", file.path.split("/").pop()),
          el("span", "code-file-meta", `${file.language}${file.draft !== file.content ? " • unsaved" : ""}`));
        tree.append(item);
      }
    }
    if (!files.length) tree.append(el("p", "muted", "No files match the filter."));
    container.append(tree);
    if (files.length > codeUi.treeLimit) container.append(button(`Show more files (${files.length} total)`, "secondary-button compact", () => { codeUi.treeLimit += 200; render(); }));
  }
  function renderCodeEditor(container, project) {
    const file = activeCodeFile(project);
    const tabs = el("div", "code-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "Open files");
    for (const id of project.openFileIds) {
      const open = project.files.find((item) => item.id === id); if (!open) continue;
      const tab = el("div", `code-tab${open.id === project.activeFileId ? " active" : ""}`);
      const selectTab = button(`${open.path.split("/").pop()}${open.draft !== open.content ? " •" : ""}`, "code-tab-main", () => openCodeFile(open.id));
      selectTab.setAttribute("role", "tab"); selectTab.setAttribute("aria-selected", String(open.id === project.activeFileId)); selectTab.title = open.path;
      const close = button("✕", "code-tab-close", () => closeCodeTab(open.id)); close.setAttribute("aria-label", `Close ${open.path}`);
      tab.append(selectTab, close); tabs.append(tab);
    }
    container.append(tabs);
    if (!file) { container.append(el("div", "empty", "Create or import a file to start coding.")); return; }
    const toolbar = el("div", "code-toolbar");
    const status = el("span", "muted small", "");
    const countLines = (text) => { let lines = 1; for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) lines++; return lines; };
    const updateStatus = (editor) => {
      const caret = editor.selectionStart;
      let line = 1, lineStart = 0;
      for (let i = editor.value.indexOf("\n"); i !== -1 && i < caret; i = editor.value.indexOf("\n", i + 1)) { line++; lineStart = i + 1; }
      status.textContent = `${file.path} · ${file.language} · Ln ${line}, Col ${caret - lineStart + 1} · ${countLines(editor.value)} lines · ${editor.value.length} chars${file.draft !== file.content ? " · unsaved draft autosaved" : " · saved"}`;
    };
    toolbar.append(
      button("Save", "primary-button compact", () => { file.content = file.draft; file.updatedAt = Date.now(); save(true); render(); toast("File saved locally.", "success"); }),
      button("Undo", "secondary-button compact", () => undoCodeChange()),
      button("Redo", "secondary-button compact", () => redoCodeChange()),
      button("Format", "secondary-button compact", () => formatCodeFile(file)),
      button("Comment", "secondary-button compact", () => toggleCodeComment(file)),
      button("Duplicate line", "secondary-button compact", () => duplicateCodeLine(file)),
      button("Go to line", "secondary-button compact", () => goToCodeLine(file)),
      status
    );
    container.append(toolbar);
    const settings = el("div", "code-editor-settings");
    const wrap = checkbox("Wrap", state.settings.codeWrap);
    wrap.box.addEventListener("change", () => { state.settings.codeWrap = wrap.box.checked; save(true); render(); });
    const font = select([[11,"11 px"],[12,"12 px"],[14,"14 px"],[16,"16 px"],[18,"18 px"],[20,"20 px"]], state.settings.codeFontSize);
    font.setAttribute("aria-label", "Editor font size");
    font.addEventListener("change", () => { state.settings.codeFontSize = Number(font.value); save(true); render(); });
    const tabSize = select([[2,"2 spaces"],[4,"4 spaces"]], state.settings.codeTabSize);
    tabSize.setAttribute("aria-label", "Tab size");
    tabSize.addEventListener("change", () => { state.settings.codeTabSize = Number(tabSize.value); save(true); render(); });
    settings.append(wrap.label, field("Font", font), field("Indent", tabSize));
    container.append(settings);
    const editorWrap = el("div", "code-editor-wrap");
    const lines = el("pre", "code-lines"); lines.setAttribute("aria-hidden", "true");
    const editor = textarea(file.draft, "Write code here"); editor.className = "code-editor"; editor.spellcheck = false;
    editor.setAttribute("aria-label", `Code editor for ${file.path}`); editor.dataset.codeEditor = "true";
    editor.classList.add(`code-font-${state.settings.codeFontSize}`); lines.classList.add(`code-font-${state.settings.codeFontSize}`);
    editor.wrap = state.settings.codeWrap ? "soft" : "off";
    let drawnLineCount = 0;
    const drawLines = () => {
      const count = Math.min(20000, countLines(editor.value));
      if (count === drawnLineCount) return; /* Typing within a line must not repaint the gutter. */
      drawnLineCount = count;
      lines.textContent = Array.from({ length: count }, (_v, i) => i + 1).join("\n");
    };
    drawLines(); updateStatus(editor);
    editor.addEventListener("scroll", () => { if (lines.scrollTop !== editor.scrollTop) lines.scrollTop = editor.scrollTop; }, { passive: true });
    editor.addEventListener("click", () => updateStatus(editor));
    editor.addEventListener("keyup", () => updateStatus(editor));
    editor.addEventListener("input", () => {
      if (editor.value.length > Core.LIMITS.codeFileChars) {
        editor.value = editor.value.slice(0, Core.LIMITS.codeFileChars);
        toast(`File size limit reached (${Core.LIMITS.codeFileChars.toLocaleString()} characters). Extra text was not kept.`, "error");
      }
      file.draft = editor.value; file.updatedAt = Date.now(); project.updatedAt = Date.now();
      drawLines(); updateStatus(editor);
      clearTimeout(codeTimer); codeTimer = setTimeout(() => {
        save(true);
        const refresh = () => { const preview = $("[data-code-preview]"); if (preview) preview.replaceChildren(syntaxPreview(file)); };
        if (window.requestIdleCallback) requestIdleCallback(refresh, { timeout: 1500 }); else refresh();
      }, 700);
    });
    editor.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); editor.blur(); return; }
      if (event.key === "Tab") {
        event.preventDefault(); const spaces = " ".repeat(state.settings.codeTabSize);
        editor.setRangeText(spaces, editor.selectionStart, editor.selectionEnd, "end");
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "/") { event.preventDefault(); toggleCodeComment(file, editor); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") { event.preventDefault(); duplicateCodeLine(file, editor); }
      if (event.altKey && event.key === "ArrowUp") { event.preventDefault(); moveCodeLine(file, -1, editor); }
      if (event.altKey && event.key === "ArrowDown") { event.preventDefault(); moveCodeLine(file, 1, editor); }
    });
    editorWrap.append(lines, editor); container.append(editorWrap);
    const outline = Core.codeOutline(file.path, file.draft);
    const outlineCard = el("section", "card code-outline");
    outlineCard.append(el("h3", "", "Outline"));
    if (!outline.length) outlineCard.append(el("p", "muted", "No functions, classes, or headings detected."));
    for (const symbol of outline.slice(0, 100)) outlineCard.append(button(`${symbol.name} · line ${symbol.line}`, "list-item", () => jumpToCodeLine(editor, symbol.line)));
    const previewCard = el("section", "card code-preview-card");
    previewCard.append(el("h3", "", "Syntax preview"));
    const previewHost = el("div"); previewHost.dataset.codePreview = "true"; previewHost.append(syntaxPreview(file)); previewCard.append(previewHost);
    container.append(outlineCard, previewCard);
  }
  function jumpToCodeLine(editor, line) {
    const lines = editor.value.split("\n"); const target = Math.max(1, Math.min(lines.length, line));
    const index = lines.slice(0, target - 1).reduce((sum, item) => sum + item.length + 1, 0);
    editor.focus(); editor.setSelectionRange(index, index);
    editor.scrollTop = Math.max(0, (target - 3) * (state.settings.codeFontSize * 1.55));
  }
  function goToCodeLine(file) {
    const content = el("div"); const line = input("1", "number", "Line number"); line.min = "1";
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Go", "primary-button", () => {
      closeModal(true); const editor = $("[data-code-editor]"); if (editor) jumpToCodeLine(editor, Number(line.value) || 1);
    }));
    content.append(field("Line", line), row); openModal(`Go to line in ${file.path}`, content);
  }
  function pushCodeUndo(file, before) {
    codeUi.undoStack.push({ fileId: file.id, before, after: file.draft });
    codeUi.undoStack = codeUi.undoStack.slice(-50); codeUi.redoStack = [];
  }
  function undoCodeChange() {
    const project = activeCodeProject(); const change = codeUi.undoStack.pop();
    if (!change) { toast("Nothing to undo.", "info"); return; }
    const file = project.files.find((item) => item.id === change.fileId); if (!file) return;
    codeUi.redoStack.push(change); file.draft = change.before; project.activeFileId = file.id; save(true); render();
  }
  function redoCodeChange() {
    const project = activeCodeProject(); const change = codeUi.redoStack.pop();
    if (!change) { toast("Nothing to redo.", "info"); return; }
    const file = project.files.find((item) => item.id === change.fileId); if (!file) return;
    codeUi.undoStack.push(change); file.draft = change.after; project.activeFileId = file.id; save(true); render();
  }
  function formatCodeFile(file) {
    const before = file.draft;
    try {
      if (file.language === "json") file.draft = `${JSON.stringify(JSON.parse(file.draft), null, state.settings.codeTabSize)}\n`;
      else file.draft = file.draft.replace(/[ \t]+$/gm, "").replace(/\n{4,}/g, "\n\n\n").replace(/\n*$/, "\n");
      pushCodeUndo(file, before); save(true); render(); toast("Formatted safely.", "success");
    } catch { toast("JSON is invalid, so formatting was not applied.", "error"); }
  }
  function editorLineRange(editor) {
    const start = editor.value.lastIndexOf("\n", Math.max(0, editor.selectionStart - 1)) + 1;
    let end = editor.value.indexOf("\n", editor.selectionEnd); if (end < 0) end = editor.value.length;
    return { start, end };
  }
  function toggleCodeComment(file, editor = $("[data-code-editor]")) {
    if (!editor) return; const before = file.draft; const { start, end } = editorLineRange(editor);
    const marker = ["python","shell","yaml","ruby","toml"].includes(file.language) ? "# " : "// ";
    const block = editor.value.slice(start, end).split("\n");
    const uncomment = block.every((line) => !line.trim() || line.trimStart().startsWith(marker.trim()));
    const next = block.map((line) => uncomment ? line.replace(marker, "") : `${marker}${line}`).join("\n");
    editor.setRangeText(next, start, end, "select"); file.draft = editor.value; pushCodeUndo(file, before); save(true); render();
  }
  function duplicateCodeLine(file, editor = $("[data-code-editor]")) {
    if (!editor) return; const before = file.draft; const { start, end } = editorLineRange(editor);
    const line = editor.value.slice(start, end);
    editor.setRangeText(`${line}\n${line}`, start, end, "end"); file.draft = editor.value; pushCodeUndo(file, before); save(true); render();
  }
  function moveCodeLine(file, direction, editor) {
    const before = file.draft; const lines = editor.value.split("\n");
    const current = editor.value.slice(0, editor.selectionStart).split("\n").length - 1;
    const target = current + direction; if (target < 0 || target >= lines.length) return;
    [lines[current], lines[target]] = [lines[target], lines[current]];
    file.draft = lines.join("\n"); pushCodeUndo(file, before); save(true); render();
    requestAnimationFrame(() => { const next = $("[data-code-editor]"); if (next) jumpToCodeLine(next, target + 1); });
  }
  const CODE_SNIPPETS = [
    { title: "Fetch with timeout", language: "javascript", body: "async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {\n  const controller = new AbortController();\n  const timer = setTimeout(() => controller.abort(), timeoutMs);\n  try { return await fetch(url, { ...options, signal: controller.signal }); }\n  finally { clearTimeout(timer); }\n}\n" },
    { title: "Node test", language: "javascript", body: "import test from \"node:test\";\nimport assert from \"node:assert/strict\";\n\ntest(\"behavior\", () => {\n  assert.equal(true, true);\n});\n" },
    { title: "Python main guard", language: "python", body: "def main() -> None:\n    pass\n\nif __name__ == \"__main__\":\n    main()\n" },
    { title: "Accessible button", language: "html", body: "<button type=\"button\" aria-label=\"Describe action\">Action</button>\n" }
  ];
  function renderCodeAi(container, project) {
    const file = activeCodeFile(project); const agent = activeAgent(); const provider = providerFor(agent);
    container.append(el("h3", "", "AI coding assistant"),
      el("p", "muted", `${agent.name} · ${provider.name} · ${provider.model}. Secret files are excluded and likely secrets are redacted from context.`));
    const action = select([["explain","Explain"],["refactor","Refactor"],["fix","Fix bugs"],["tests","Generate tests"],["review","Review"]], codeUi.aiAction);
    action.setAttribute("aria-label", "AI coding action");
    action.addEventListener("change", () => { codeUi.aiAction = action.value; });
    const contextMode = select([["active","Active file"],["open","Open files"],["project","Whole project (capped)"]], codeUi.contextMode);
    contextMode.setAttribute("aria-label", "AI context");
    contextMode.addEventListener("change", () => { codeUi.contextMode = contextMode.value; });
    const prompt = textarea(codeUi.aiPrompt, "Describe the coding task, constraints, and expected behavior");
    prompt.setAttribute("aria-label", "AI coding prompt");
    prompt.addEventListener("input", () => { codeUi.aiPrompt = prompt.value; });
    const output = el("pre", "code code-ai-output", codeUi.aiOutput || "AI output will appear here. Proposed file changes require diff review before applying.");
    output.setAttribute("aria-live", "polite");
    const row = el("div", "row");
    const runButton = button(codeRun ? "Running…" : "Run AI", codeRun ? "primary-button is-loading" : "primary-button", () => runCodeAi(project, file, output));
    runButton.disabled = Boolean(codeRun);
    if (codeRun) runButton.setAttribute("aria-busy", "true");
    row.append(runButton, button("Cancel", "danger-button", () => { if (codeRun) codeRun.controller.abort(); }));
    container.append(field("Action", action), field("Context", contextMode), field("Task", prompt), row, output);
    if (codeUi.proposal && codeUi.proposal.projectId !== project.id) codeUi.proposal = null;
    if (codeUi.proposal && file) {
      const targetFile = project.files.find((item) => item.path === codeUi.proposal.targetPath);
      const stale = codeUi.proposal.baseDraft !== undefined && (targetFile ? targetFile.draft : "") !== codeUi.proposal.baseDraft;
      const diff = Core.diffLines(codeUi.proposal.baseDraft !== undefined ? codeUi.proposal.baseDraft : (targetFile ? targetFile.draft : ""), codeUi.proposal.content);
      const card = el("section", "card code-diff-card");
      card.append(el("h3", "", `Proposed change for ${codeUi.proposal.targetPath || file.path}`),
        el("p", "muted", `${diff.additions} additions · ${diff.removals} removals${diff.truncated ? " · diff truncated for performance" : ""}`));
      if (stale) card.append(el("p", "muted", "This file changed after the proposal was generated. Applying is blocked so newer edits are not overwritten. Reject the proposal and run AI again."));
      const diffBox = el("div", "code-diff"); diffBox.setAttribute("aria-label", "Proposed code diff");
      for (const item of diff.rows.slice(0, 1000)) {
        const line = el("div", `code-diff-line ${item.type}`);
        line.append(el("span", "code-diff-number", String(item.afterLine || item.beforeLine || "")),
          el("span", "code-diff-sign", item.type === "add" ? "+" : item.type === "remove" ? "−" : " "),
          el("code", "", item.text || " "));
        diffBox.append(line);
      }
      const actions = el("div", "row");
      actions.append(button("Reject proposal", "danger-button", () => { codeUi.proposal = null; codeLog("ai", `Rejected AI proposal for ${file.path}.`); save(true); render(); }),
        button("Apply proposal", "primary-button", () => {
          if (stale) { toast("Proposal is stale. Reject it and run AI again.", "error"); return; }
          if (codeUi.proposal.projectId !== project.id) { codeUi.proposal = null; render(); return; }
          const targetPath = codeUi.proposal.targetPath || file.path;
          codeCheckpoint(`Before AI change to ${targetPath}`);
          let target = project.files.find((item) => item.path === targetPath);
          if (!target) {
            target = Core.normalizeCodeFile({ path: targetPath, content: "", draft: "" });
            if (!target) { toast("Proposal target path is not a supported text file.", "error"); return; }
            project.files.push(target); project.files.sort((a,b) => a.path.localeCompare(b.path));
          }
          const before = target.draft; target.draft = codeUi.proposal.content; pushCodeUndo(target, before);
          if (!project.openFileIds.includes(target.id)) project.openFileIds.push(target.id);
          project.activeFileId = target.id; codeUi.proposal = null; codeUi.panel = "editor";
          codeLog("ai", `Applied reviewed AI proposal to ${targetPath}.`); save(true); render(); toast("Proposal applied as an unsaved draft. Review and save.", "success");
        }));
      card.append(diffBox, actions); container.append(card);
    }
  }
  async function runCodeAi(project, file, output) {
    if (codeRun) { toast("Another code operation is already running.", "error"); return; }
    if (!file) { toast("Open a file first.", "error"); return; }
    const agent = activeAgent(); const provider = providerFor(agent);
    const actionLabels = { explain: "Explain the code, data flow, risks, and edge cases.", refactor: "Refactor for clarity, performance, and maintainability without changing behavior. Return the complete revised file in one fenced code block, then a short summary.",
      fix: "Find and fix bugs and security issues. Return the complete corrected file in one fenced code block, then explain each fix.", tests: "Generate thorough automated tests. Return the complete test file in one fenced code block, then list coverage and limitations.",
      review: "Review for correctness, security, accessibility, performance, lifecycle cleanup, and missing tests. Rank findings by severity." };
    const action = codeUi.aiAction;
    const projectId = project.id; const fileId = file.id; const filePath = file.path; const baseDraft = file.draft;
    const task = codeUi.aiPrompt.trim() || actionLabels[action];
    const context = Core.codeContext(project, file.id, codeUi.contextMode, 60000);
    const controller = new AbortController(); codeRun = { controller, kind: "code-ai", projectId };
    const epoch = workspaceEpoch;
    output.textContent = "Working…"; render();
    try {
      let reply;
      if (provider.type === "demo") {
        await new Promise((resolve, reject) => { const timer = setTimeout(resolve, 250); controller.signal.addEventListener("abort", () => { clearTimeout(timer); reject(controller.signal.reason || new Error("Cancelled.")); }, { once: true }); });
        const outline = Core.codeOutline(file.path, file.draft);
        if (action === "tests") {
          const testBody = file.language === "python"
            ? `def test_${file.path.split("/").pop().replace(/\W/g, "_")}():\n    assert True  # Replace with behavior-specific assertions.\n`
            : `import test from "node:test";\nimport assert from "node:assert/strict";\n\ntest("${file.path} behavior", () => {\n  assert.ok(true, "Replace with behavior-specific assertions.");\n});\n`;
          reply = `Offline Demo test proposal for ${file.path}. Connect a real provider for project-specific tests.\n\n\`\`\`${file.language}\n${testBody}\`\`\``;
        } else if (action === "explain" || action === "review") {
          reply = `Offline Demo ${action} for ${file.path}\n\nLanguage: ${file.language}\nLines: ${file.draft.split("\n").length}\nSymbols: ${outline.map((s) => `${s.name} (line ${s.line})`).join(", ") || "none detected"}\n\nConnect an OpenAI-compatible provider or Ollama for model-generated analysis. No code was changed.`;
        } else {
          reply = "Offline Demo does not invent a refactor or bug fix. Connect an OpenAI-compatible provider or Ollama, then run the action again. No code was changed.";
        }
      } else {
        reply = await runProviderMessages(agent, [{ role: "user", content: `${actionLabels[action]}\n\nTask: ${task}\n\nActive file: ${filePath}\n\n${context}` }],
          controller.signal, (status) => { codeUi.aiOutput = status; },
          "You are a senior software engineer. Be precise, secure, and test-oriented. Never claim code was executed unless tool output proves it. For file-changing actions, return one complete fenced code block for the active file.");
      }
      if (epoch !== workspaceEpoch) return;
      codeUi.aiOutput = reply;
      const proposal = ["refactor","fix","tests"].includes(action) ? Core.extractCodeProposal(reply) : null;
      if (proposal) {
        const base = filePath.split("/").pop().replace(/\.[^.]+$/, "");
        const ext = file.language === "python" ? "py" : file.language === "typescript" ? "ts" : "mjs";
        proposal.targetPath = action === "tests" ? `tests/${base}.test.${ext}` : filePath;
        proposal.projectId = projectId;
        proposal.fileId = fileId;
        const currentProject = state.codeProjects.find((item) => item.id === projectId);
        const targetNow = currentProject && currentProject.files.find((item) => item.path === proposal.targetPath);
        proposal.baseDraft = action === "tests" ? (targetNow ? targetNow.draft : "") : baseDraft;
      }
      codeUi.proposal = proposal && proposal.content !== proposal.baseDraft ? proposal : null;
      state.usage.requests++; state.usage.estimatedTokens += Core.estimateTokens(context + reply);
      codeLog("ai", `${action} completed for ${filePath}${codeUi.proposal ? "; proposal awaiting review" : ""}.`);
      logActivity("code", `AI ${action} completed in Code Studio.`);
      toast(codeUi.proposal ? "AI proposal ready for diff review." : "AI coding task complete.", "success");
    } catch (error) {
      codeUi.aiOutput = controller.signal.aborted ? "AI coding task cancelled." : `AI coding task failed: ${error.message}`;
      toast(codeUi.aiOutput, "error");
    } finally { codeRun = null; save(true); render(); }
  }
  function renderCodeTools(container, project) {
    const file = activeCodeFile(project);
    const searchCard = el("section", "card"); searchCard.append(el("h3", "", "Project search & replace"));
    const query = input(codeUi.search, "search", "Search text or regex"); query.setAttribute("aria-label", "Project search");
    const replacement = input(codeUi.replacement, "text", "Replacement"); replacement.setAttribute("aria-label", "Replacement text");
    const regex = checkbox("Regular expression", codeUi.regex); const caseSensitive = checkbox("Case sensitive", codeUi.caseSensitive);
    const results = el("div", "code-search-results");
    const sync = () => { codeUi.search = query.value; codeUi.replacement = replacement.value; codeUi.regex = regex.box.checked; codeUi.caseSensitive = caseSensitive.box.checked; };
    const doSearch = () => {
      sync(); results.replaceChildren();
      try {
        const found = Core.codeSearch(project, query.value, { regex: regex.box.checked, caseSensitive: caseSensitive.box.checked });
        results.append(el("p", "muted", `${found.length} result${found.length === 1 ? "" : "s"}${found.length >= 500 ? " (capped)" : ""}`));
        for (const item of found.slice(0, 100)) results.append(button(`${item.path}:${item.line} — ${item.preview}`, "list-item", () => { openCodeFile(item.fileId); requestAnimationFrame(() => { const editor = $("[data-code-editor]"); if (editor) jumpToCodeLine(editor, item.line); }); }));
      } catch (error) { results.append(el("p", "muted", error.message)); }
    };
    const searchRow = el("div", "row");
    searchRow.append(button("Search project", "primary-button compact", doSearch),
      button("Replace in file", "secondary-button compact", () => replaceCode(false)),
      button("Replace in project", "danger-button compact", () => replaceCode(true)));
    function replaceCode(all) {
      sync(); if (!query.value) { toast("Enter search text first.", "error"); return; }
      const run = () => {
        try {
          codeCheckpoint("Before search and replace");
          const result = Core.codeReplace(project, query.value, replacement.value, { regex: regex.box.checked, caseSensitive: caseSensitive.box.checked, fileId: all ? "" : file && file.id });
          Object.assign(project, result.project);
          codeUi.proposal = null; codeUi.undoStack = []; codeUi.redoStack = [];
          codeLog("edit", `Replaced ${result.replacements} matches${all ? " across project" : " in active file"}.`);
          save(true); render();
          toast(`${result.replacements} replacements made as unsaved drafts.${result.skippedFiles ? ` ${result.skippedFiles} file(s) skipped over the size limit.` : ""}`, "success");
        } catch (error) { toast(error.message, "error"); }
      };
      if (all) confirmAction("Replace across project", "This changes matching drafts in every file. A checkpoint will be created first.", "Replace all", run); else run();
    }
    searchCard.append(field("Search", query), field("Replace with", replacement), regex.label, caseSensitive.label, searchRow, results);
    container.append(searchCard);
    const snippetCard = el("section", "card"); snippetCard.append(el("h3", "", "Snippets & templates"));
    for (const snippet of [...CODE_SNIPPETS, ...state.codeSnippets]) {
      const row = el("div", "row between");
      row.append(el("span", "", `${snippet.title} · ${snippet.language}`), button("Insert", "secondary-button compact", () => {
        if (!file) return; const before = file.draft; file.draft = `${file.draft}${file.draft.endsWith("\n") || !file.draft ? "" : "\n"}${snippet.body}`;
        pushCodeUndo(file, before); save(true); codeUi.panel = "editor"; render(); toast("Snippet inserted as an unsaved draft.", "success");
      }));
      snippetCard.append(row);
    }
    snippetCard.append(button("Save selection as snippet", "primary-button compact", () => {
      const editor = $("[data-code-editor]"); const selected = editor && editor.value.slice(editor.selectionStart, editor.selectionEnd);
      if (!selected || !selected.trim()) { toast("Select code in the editor first.", "error"); return; }
      state.codeSnippets.unshift({ id: Core.id("snippet"), title: `${file.path.split("/").pop()} snippet`, language: file.language, body: selected.slice(0,50000), favorite: false, createdAt: Date.now() });
      state.codeSnippets = state.codeSnippets.slice(0, Core.LIMITS.codeSnippets); save(true); render(); toast("Snippet saved.", "success");
    }));
    container.append(snippetCard);
    const commandCard = el("section", "card"); commandCard.append(el("h3", "", "Command planner"),
      el("p", "muted", "Browser and Android do not execute shell commands. Plan and copy commands here, or send an explicitly approved request to an MCP tool."));
    const goal = input(codeUi.commandGoal, "text", "Goal, for example: run tests and build");
    goal.addEventListener("input", () => { codeUi.commandGoal = goal.value; });
    const planHost = el("div", "grid");
    const drawPlan = () => {
      planHost.replaceChildren();
      for (const step of Core.commandPlan(project, goal.value)) {
        const item = el("article", "card code-command");
        item.append(el("strong", "", step.title), el("p", "muted", step.purpose));
        if (step.command) {
          item.append(el("pre", "code", step.command), el("span", step.risk.level === "normal" ? "pill" : "pill red", `Risk: ${step.risk.level}${step.risk.reasons.length ? ` — ${step.risk.reasons.join(" ")}` : ""}`),
            button("Copy command", "secondary-button compact", async () => { try { await navigator.clipboard.writeText(step.command); toast("Command copied.", "success"); } catch { toast("Clipboard is unavailable.", "error"); } }),
            button("Use in MCP request", "secondary-button compact", () => { codeUi.commandText = step.command; codeUi.mcpArgs = JSON.stringify({ command: step.command }, null, 2); render(); }));
        }
        planHost.append(item);
      }
    };
    commandCard.append(field("Goal", goal), button("Build plan", "primary-button compact", drawPlan), planHost);
    const custom = input(codeUi.commandText, "text", "Command to assess");
    custom.addEventListener("input", () => { codeUi.commandText = custom.value; });
    const risk = Core.commandRisk(codeUi.commandText);
    commandCard.append(field("Assess a command", custom), el("p", "muted", codeUi.commandText ? `Risk: ${risk.level}. ${risk.reasons.join(" ") || "No known destructive pattern detected; still review before running."}` : "Enter a command to assess known destructive patterns."));
    container.append(commandCard);
    const mcpCard = el("section", "card"); mcpCard.append(el("h3", "", "Approved MCP execution"),
      el("p", "muted", "Execution happens only on the connected MCP server, never silently in this browser or Android app. Every request requires explicit approval."));
    if (!state.mcpServers.length) mcpCard.append(el("p", "muted", "Connect an MCP server in Tools & MCP first."));
    else {
      const serverSelect = select(state.mcpServers.map((server) => [server.id, server.name]), codeUi.mcpServerId || state.mcpServers[0].id);
      const selectedServer = () => state.mcpServers.find((server) => server.id === serverSelect.value) || state.mcpServers[0];
      const toolSelect = select(selectedServer().tools.length ? selectedServer().tools.map((tool) => [tool.name, tool.name]) : [["", "No tools discovered"]], codeUi.mcpToolName);
      serverSelect.addEventListener("change", () => { codeUi.mcpServerId = serverSelect.value; codeUi.mcpToolName = ""; render(); });
      toolSelect.addEventListener("change", () => { codeUi.mcpToolName = toolSelect.value; });
      const args = textarea(codeUi.mcpArgs, "JSON object arguments");
      args.addEventListener("input", () => { codeUi.mcpArgs = args.value; });
      mcpCard.append(field("MCP server", serverSelect), field("Tool", toolSelect), field("Arguments (JSON object)", args),
        button("Review & approve MCP call", "primary-button", () => approveCodeMcpCall(selectedServer(), toolSelect.value, args.value)));
    }
    container.append(mcpCard);
    const checkpointCard = el("section", "card"); checkpointCard.append(el("h3", "", "Checkpoints"),
      button("Create checkpoint", "secondary-button compact", () => { codeCheckpoint("Manual checkpoint"); save(true); render(); toast("Checkpoint created.", "success"); }));
    for (const checkpoint of project.checkpoints) {
      const row = el("div", "row between");
      row.append(el("span", "", `${checkpoint.label} · ${new Date(checkpoint.createdAt).toLocaleString("en-GB")}`),
        button("Restore", "secondary-button compact", () => confirmAction("Restore checkpoint", "Current drafts will be replaced. A new checkpoint of the current state will be created first.", "Restore", () => {
          codeCheckpoint("Before checkpoint restore");
          const secretFiles = project.files.filter((item) => Core.isSecretCodePath(item.path));
          project.files = checkpoint.files.map((item) => Core.normalizeCodeFile({ path: item.path, content: item.content, draft: item.content })).filter(Boolean);
          for (const secretFile of secretFiles) {
            if (!project.files.some((item) => item.path.toLowerCase() === secretFile.path.toLowerCase())) project.files.push(secretFile);
          }
          project.files.sort((a,b) => a.path.localeCompare(b.path));
          codeUi.proposal = null; codeUi.undoStack = []; codeUi.redoStack = [];
          project.openFileIds = project.files[0] ? [project.files[0].id] : []; project.activeFileId = project.openFileIds[0] || "";
          codeLog("checkpoint", `Restored checkpoint ${checkpoint.label}.`); save(true); render(); toast("Checkpoint restored.", "success");
        })));
      checkpointCard.append(row);
    }
    container.append(checkpointCard);
    const logCard = el("section", "card"); logCard.append(el("h3", "", "Output & activity log"));
    if (!project.log.length) logCard.append(el("p", "muted", "No Code Studio activity yet."));
    for (const entry of project.log.slice(0, 100)) {
      const item = el("article", "code-log-entry");
      item.append(el("strong", "", `${entry.kind} · ${new Date(entry.createdAt).toLocaleString("en-GB")}`), el("pre", "code", entry.message));
      logCard.append(item);
    }
    container.append(logCard);
  }
  function approveCodeMcpCall(server, toolName, argsText) {
    if (!server || !toolName) { toast("Choose an MCP server and discovered tool first.", "error"); return; }
    if (!server.enabled) { toast("This MCP server is disabled. Enable it before execution.", "error"); return; }
    let args; try { args = JSON.parse(argsText || "{}"); } catch { toast("MCP arguments must be valid JSON.", "error"); return; }
    if (!args || typeof args !== "object" || Array.isArray(args)) { toast("MCP arguments must be a JSON object.", "error"); return; }
    const command = typeof args.command === "string" ? args.command : "";
    const risk = Core.commandRisk(command);
    showChoice("Approve MCP execution", `Server: ${server.name}\nTool: ${toolName}\nRisk: ${risk.level}${risk.reasons.length ? `\n${risk.reasons.join("\n")}` : ""}\nArguments: ${JSON.stringify(args).slice(0, 1500)}`, [
      ["Cancel", "secondary-button", () => {}],
      ["Approve & execute on MCP server", "primary-button", async () => {
        if (codeRun) { toast("Another code operation is already running.", "error"); return; }
        const controller = new AbortController(); const client = new Core.McpClient(server, { timeoutMs: 120000 });
        codeRun = { controller, client, kind: "code-mcp" }; render();
        try {
          await client.initialize(controller.signal);
          const output = await client.callTool(toolName, args, controller.signal);
          codeLog("mcp-output", JSON.stringify(output, null, 2).slice(0, 20000));
          state.usage.toolCalls++; logActivity("mcp", `Approved Code Studio MCP tool ${toolName} on ${server.name}.`);
          toast("MCP execution complete. Output is in the log.", "success");
        } catch (error) {
          codeLog("mcp-error", controller.signal.aborted ? "MCP execution cancelled." : `MCP execution failed: ${error.message}`);
          toast(controller.signal.aborted ? "MCP execution cancelled." : error.message, "error");
        } finally { client.close(); codeRun = null; save(true); render(); }
      }]
    ]);
  }
  function renderCodeStudio(main) {
    const project = activeCodeProject(); const file = activeCodeFile(project); const dirty = codeDirtyFiles(project);
    const shell = el("section", "code-studio");
    const header = el("div", "code-studio-head");
    const title = el("div");
    title.append(el("h2", "", "Code Studio"), el("p", "muted", "Local projects, multi-file editing, AI diff review, safe import/export, and approved MCP execution."));
    const headActions = el("div", "row");
    headActions.append(button("New project", "primary-button compact", () => codeProjectModal()),
      button("Import files", "secondary-button compact", importCodeFiles),
      button("Import ZIP / JSON", "secondary-button compact", importCodeBundle),
      button("GitHub import", "secondary-button compact", githubImportModal));
    header.append(title, headActions); shell.append(header);
    const projectBar = el("div", "code-project-bar");
    const projectSelect = select(state.codeProjects.map((item) => [item.id, item.name]), project.id);
    projectSelect.setAttribute("aria-label", "Active code project");
    projectSelect.addEventListener("change", () => {
      const switchProject = () => { state.settings.activeCodeProjectId = projectSelect.value; codeUi.proposal = null; codeUi.undoStack = []; codeUi.redoStack = []; save(true); render(); };
      if (dirty.length) showChoice("Unsaved code changes", "Save drafts before switching projects, discard them, or stay.", [
        ["Stay", "primary-button", () => render()],
        ["Discard & switch", "danger-button", () => { discardCodeDrafts(); switchProject(); }],
        ["Save & switch", "secondary-button", () => { saveAllCodeFiles(); switchProject(); }]
      ]); else switchProject();
    });
    projectBar.append(field("Project", projectSelect),
      el("span", dirty.length ? "pill red" : "pill", dirty.length ? `${dirty.length} unsaved file${dirty.length === 1 ? "" : "s"}` : "All files saved"),
      el("span", "pill", `${project.files.length} files`),
      button("Edit", "secondary-button compact", () => codeProjectModal(project)),
      button("Export JSON", "secondary-button compact", () => download(`${project.name}-agentforge-project.json`, JSON.stringify(Core.exportCodeProject(project), null, 2))),
      button("Export ZIP", "secondary-button compact", () => downloadBlob(`${project.name}.zip`, new Blob([Core.createStoredZip(project.files.map((item) => ({ path: item.path, content: item.draft })))], { type: "application/zip" }))),
      button("Delete project", "danger-button compact", () => confirmAction("Delete project", `Delete ${project.name} and its local drafts? Export first if you need a copy.`, "Delete", () => {
        if (codeRun && codeRun.projectId === project.id) codeRun.controller.abort();
        codeUi.proposal = null; codeUi.undoStack = []; codeUi.redoStack = [];
        state.codeProjects = state.codeProjects.filter((item) => item.id !== project.id);
        if (!state.codeProjects.length) state.codeProjects = [Core.codeProjectTemplate("blank")];
        state.settings.activeCodeProjectId = state.codeProjects[0].id; save(true); render(); toast("Project deleted.", "success");
      })));
    if (project.description) projectBar.append(el("p", "muted code-project-description", project.description));
    if (project.sourceUrl) projectBar.append(el("p", "muted small", `Source: ${project.sourceUrl} (read-only import)`));
    shell.append(projectBar);
    const panelTabs = el("div", "code-panel-tabs"); panelTabs.setAttribute("role", "tablist"); panelTabs.setAttribute("aria-label", "Code Studio panels");
    for (const [panel, label] of [["files","Files"],["editor","Editor"],["ai","AI"],["tools","Search & Tools"]]) {
      const tab = button(label, `code-panel-tab${codeUi.panel === panel ? " active" : ""}`, () => { codeUi.panel = panel; render(); });
      tab.setAttribute("role", "tab"); tab.setAttribute("aria-selected", String(codeUi.panel === panel)); panelTabs.append(tab);
    }
    shell.append(panelTabs);
    const layout = el("div", "code-layout");
    const filesPanel = el("aside", `card code-panel code-files-panel${codeUi.panel === "files" ? " mobile-active" : ""}`);
    filesPanel.append(el("h3", "", "Explorer"));
    const fileActions = el("div", "row");
    fileActions.append(button("New file", "primary-button compact", () => codeFileModal()),
      button("Quick open", "secondary-button compact", quickOpenCodeFile));
    if (file) fileActions.append(button("Rename", "secondary-button compact", () => codeFileModal(file)),
      button("Duplicate", "secondary-button compact", () => codeFileModal(file, true)),
      button("Delete", "danger-button compact", () => confirmAction("Delete file", `Delete ${file.path}? A checkpoint will be created first.`, "Delete", () => {
        codeCheckpoint(`Before deleting ${file.path}`);
        if (codeUi.proposal && codeUi.proposal.targetPath === file.path) codeUi.proposal = null;
        codeUi.undoStack = codeUi.undoStack.filter((item) => item.fileId !== file.id);
        codeUi.redoStack = codeUi.redoStack.filter((item) => item.fileId !== file.id);
        project.files = project.files.filter((item) => item.id !== file.id);
        project.openFileIds = project.openFileIds.filter((id) => id !== file.id);
        project.activeFileId = project.openFileIds[0] || (project.files[0] && project.files[0].id) || "";
        save(true); render(); toast("File deleted.", "success");
      })));
    filesPanel.append(fileActions); renderCodeTree(filesPanel, project);
    const editorPanel = el("section", `card code-panel code-editor-panel${codeUi.panel === "editor" ? " mobile-active" : ""}`);
    renderCodeEditor(editorPanel, project);
    const sidePanel = el("aside", `card code-panel code-side-panel${["ai","tools"].includes(codeUi.panel) ? " mobile-active" : ""}`);
    const sideTabs = el("div", "row");
    sideTabs.append(button("AI", codeUi.panel === "ai" ? "primary-button compact" : "secondary-button compact", () => { codeUi.panel = "ai"; render(); }),
      button("Search & Tools", codeUi.panel === "tools" ? "primary-button compact" : "secondary-button compact", () => { codeUi.panel = "tools"; render(); }));
    sidePanel.append(sideTabs);
    if (codeUi.panel === "tools") renderCodeTools(sidePanel, project); else renderCodeAi(sidePanel, project);
    layout.append(filesPanel, editorPanel, sidePanel); shell.append(layout);
    shell.append(el("p", "muted small code-shortcuts", "Shortcuts: Ctrl/Cmd+S save all · Ctrl/Cmd+P quick open · Ctrl/Cmd+/ comment · Ctrl/Cmd+D duplicate line · Alt+↑/↓ move line · Ctrl/Cmd+` tools. Drafts autosave locally; Save marks them as the saved version."));
    main.append(shell);
  }

  function renderTools(main) {
    main.append(pageHead("Tools & MCP", "Use safe built-in tools or connect remote MCP servers over Streamable HTTP.", [
      button("Add MCP server", "primary-button", () => { if (!atLimit(state.mcpServers, Core.LIMITS.mcpServers, "MCP server")) editMcpServer(null); })
    ]));
    const grid = el("div", "grid two");
    const calcCard = el("section", "card");
    const expression = input("", "text", "Example: sqrt(144) + 15% * 200 (modulo: 10 % 3)");
    const calcResult = el("p", "code", "Result will appear here.");
    calcCard.append(el("h3", "", "Calculator"), field("Expression", expression), button("Calculate", "primary-button", () => {
      try { calcResult.textContent = String(Core.calculate(expression.value.replace(/(\d+(?:\.\d+)?)%(?=\s*(?:[-+*/)]|$))/g, "($1/100)"))); state.usage.toolCalls++; logActivity("tool", "Calculator used."); save(); }
      catch (error) { calcResult.textContent = error.message; }
    }), calcResult);
    const textCard = el("section", "card");
    const text = textarea("", "Text to transform");
    const mode = select([["uppercase", "Uppercase"], ["lowercase", "Lowercase"], ["title", "Title case"], ["trim-lines", "Trim empty lines"], ["word-count", "Word count"]], "word-count");
    const textResult = el("p", "code", "Result will appear here.");
    textCard.append(el("h3", "", "Text tools"), field("Text", text), field("Transform", mode), button("Run", "primary-button", () => {
      try { textResult.textContent = Core.transformText(text.value, mode.value); state.usage.toolCalls++; save(); }
      catch (error) { textResult.textContent = error.message; }
    }), textResult);
    const timeCard = el("section", "card");
    timeCard.append(el("h3", "", "Date and time"), el("p", "", new Date().toLocaleString("en-GB")), el("p", "muted", `Time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || "Local"}`));
    const noteCard = el("section", "card");
    const note = textarea("", "Save a note directly to memory");
    noteCard.append(el("h3", "", "Quick memory"), field("Note", note), button("Save to memory", "primary-button", () => {
      if (!note.value.trim()) { toast("Note is empty.", "error"); return; }
      state.memories.unshift({ id: Core.id("memory"), text: note.value.trim().slice(0, 20000), tags: ["note"], pinned: false, createdAt: Date.now() });
      note.value = ""; save(true); toast("Saved to memory.", "success");
    }));
    grid.append(calcCard, textCard, timeCard, noteCard);
    main.append(grid);
    const mcpHead = pageHead("Remote MCP servers", "Streamable HTTP only on Android and web. Desktop stdio servers require a separate bridge. Every tool call requires explicit approval.");
    main.append(mcpHead);
    if (!state.mcpServers.length) main.append(el("div", "empty", "No MCP servers connected yet."));
    const serverGrid = el("div", "grid two");
    for (const server of state.mcpServers) {
      const card = el("article", "card");
      card.append(el("h3", "", server.name), el("p", "muted", server.url || "Invalid URL"),
        el("p", "", `${server.tools.length} tools discovered${server.enabled ? "" : " · Disabled"}`));
      const actions = el("div", "row");
      actions.append(
        button(activeRun && activeRun.kind.startsWith("mcp") ? "Cancel MCP run" : "Connect & list tools", "primary-button compact", () => {
          if (activeRun && activeRun.kind.startsWith("mcp")) cancelActiveRun(); else connectMcp(server);
        }),
        button("Edit", "secondary-button compact", () => editMcpServer(server)),
        button("Delete", "danger-button compact", () => confirmAction("Delete MCP server", `Delete ${server.name}?`, "Delete", () => { state.mcpServers = state.mcpServers.filter((item) => item.id !== server.id); save(true); render(); }))
      );
      card.append(actions);
      if (server.tools.length) {
        const list = el("div", "grid");
        for (const tool of server.tools.slice(0, 100)) {
          const item = el("div", "card");
          item.append(el("strong", "", tool.name), el("p", "muted", tool.description || "No description."));
          const callButton = button("Call tool", "secondary-button compact", () => callMcpTool(server, tool));
          callButton.disabled = !server.enabled;
          item.append(callButton);
          list.append(item);
        }
        card.append(list);
      }
      serverGrid.append(card);
    }
    main.append(serverGrid);
  }
  function editMcpServer(existing) {
    const content = el("div");
    const name = input(existing ? existing.name : "", "text", "Server name");
    const url = input(existing ? existing.url : "", "url", "https://example.com/mcp");
    const auth = input(existing ? existing.authHeader : "", "password", "Optional Authorization header value");
    const enabled = checkbox("Enabled", existing ? existing.enabled : true);
    content.append(
      field("Name", name),
      field("Streamable HTTP URL", url, "HTTPS is required for public servers. HTTP is accepted only for localhost or private network addresses."),
      field("Authorization header", auth, "Stored only on this device and excluded from exports. Example: Bearer token."),
      enabled.label
    );
    const snapshot = () => JSON.stringify([name.value, url.value, auth.value, enabled.box.checked]);
    const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save server", "primary-button", () => {
      const cleanUrl = Core.validHttpUrl(url.value.trim());
      if (!name.value.trim() || !cleanUrl) { toast("Enter a name and a safe MCP URL.", "error"); return; }
      const value = { id: existing ? existing.id : Core.id("mcp"), name: name.value.trim().slice(0, 120), url: cleanUrl, authHeader: auth.value.slice(0, 4096), enabled: enabled.box.checked, tools: existing ? existing.tools : [] };
      if (existing) Object.assign(existing, value); else state.mcpServers.push(value);
      save(true); closeModal(true); render(); toast("MCP server saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit MCP server" : "Add MCP server", content, { isDirty: () => snapshot() !== initial });
  }
  async function connectMcp(server) {
    if (!server.enabled) { toast("This MCP server is disabled. Enable it before connecting.", "error"); return; }
    if (activeRun) { toast("Another run is already active.", "error"); return; }
    const controller = new AbortController();
    const client = new Core.McpClient(server, { timeoutMs: 30000 });
    activeRun = { controller, client, status: `Connecting to ${server.name}…`, kind: "mcp" };
    render();
    try {
      await client.initialize(controller.signal);
      server.tools = await client.listTools(controller.signal);
      logActivity("mcp", `Connected to ${server.name}; ${server.tools.length} tools discovered.`);
      toast(`Connected. ${server.tools.length} tools found.`, "success");
    } catch (error) {
      toast(controller.signal.aborted ? "MCP connection cancelled." : error.message, "error");
      logActivity(controller.signal.aborted ? "cancel" : "error", `MCP connection to ${server.name} ${controller.signal.aborted ? "cancelled" : "failed"}.`);
    } finally {
      client.close();
      activeRun = null;
      save(true); render();
    }
  }
  function callMcpTool(server, tool) {
    if (!server.enabled) { toast("This MCP server is disabled. Enable it before calling tools.", "error"); return; }
    const content = el("div");
    const args = textarea("{}", "JSON object arguments");
    const result = el("pre", "code", "Result will appear here.");
    content.append(el("p", "muted", tool.description || "No description."), field("Arguments (JSON object)", args));
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Review & call", "primary-button", async () => {
      let parsed;
      try { parsed = JSON.parse(args.value || "{}"); } catch { toast("Arguments must be valid JSON.", "error"); return; }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { toast("Arguments must be a JSON object.", "error"); return; }
      const execute = async () => {
        if (activeRun) { toast("Another run is already active.", "error"); return; }
        const controller = new AbortController();
        const client = new Core.McpClient(server, { timeoutMs: 60000 });
        activeRun = { controller, client, status: `Calling ${tool.name}…`, kind: "mcp-tool" };
        result.textContent = "Calling tool…";
        try {
          await client.initialize(controller.signal);
          const output = await client.callTool(tool.name, parsed, controller.signal);
          result.textContent = JSON.stringify(output, null, 2).slice(0, 50000);
          state.usage.toolCalls++;
          logActivity("mcp", `Called MCP tool ${tool.name} on ${server.name}.`);
          toast("MCP tool complete.", "success");
        } catch (error) {
          result.textContent = controller.signal.aborted ? "Tool call cancelled." : `Tool call failed: ${error.message}`;
          toast(result.textContent, "error");
        } finally {
          client.close();
          activeRun = null;
          save(true);
        }
      };
      showChoice("Approve MCP tool call", `Server: ${server.name}\nTool: ${tool.name}\nArguments: ${JSON.stringify(parsed).slice(0, 1000)}`, [
        ["Cancel", "secondary-button", () => {}],
        ["Approve & call", "primary-button", execute]
      ], true);
    }));
    content.append(row, result);
    openModal(`Call ${tool.name}`, content, { subtitle: server.name });
  }
  function renderActivity(main) {
    main.append(pageHead("Activity", "Local usage estimates and an auditable activity log.", [
      button("Clear log", "danger-button", () => confirmAction("Clear activity log", "Clear the local activity log?", "Clear", () => { state.activity = []; save(true); render(); }))
    ]));
    const stats = el("div", "grid three");
    for (const [label, value] of [["Requests", state.usage.requests], ["Estimated tokens", state.usage.estimatedTokens], ["Tool calls", state.usage.toolCalls]]) {
      const card = el("section", "card");
      card.append(el("div", "stat", value.toLocaleString()), el("p", "muted", label));
      stats.append(card);
    }
    main.append(stats);
    const card = el("section", "card");
    card.append(el("h3", "", "Recent activity"));
    if (!state.activity.length) card.append(el("p", "muted", "No activity yet."));
    for (const item of state.activity.slice(0, 200)) {
      const row = el("div", "row between");
      row.append(el("span", "", item.message), el("span", "muted small", new Date(item.createdAt).toLocaleString("en-GB")));
      card.append(row);
    }
    main.append(card);
  }
  function download(filename, text, type = "application/json") {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const anchor = el("a");
    anchor.href = url;
    anchor.download = filename.replace(/[^\w.-]+/g, "-").slice(0, 120) || "agentforge-export.json";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    objectUrls.add(url);
    const timer = setTimeout(() => { downloadTimers.delete(timer); objectUrls.delete(url); URL.revokeObjectURL(url); }, 1000);
    downloadTimers.add(timer);
  }
  function planLabel() {
    return { free: "Free plan active", "pending-verification": "Pro key pending verification", pro: "Pro plan active", expired: "Pro license expired" }[Core.planStatus(state)];
  }
  function renderSupport(main) {
    const config = Core.SUPPORT_CONFIG;
    const entitlements = Core.entitlementsFor(state);
    const license = state.support.license;
    main.append(pageHead("Pro / Support", "Free stays complete. Pro, sponsor, and crypto options are prepared honestly — nothing is sold or charged in this build yet.", [
      button("Open Settings", "secondary-button", () => navigate("settings"))
    ]));
    const hero = el("section", "card support-hero");
    const heroTop = el("div", "row between");
    heroTop.append(el("h3", "", "Your plan"), el("span", "pill", planLabel()));
    hero.append(heroTop,
      el("p", "", "Every AgentForge feature available today is included free: agents, chat, memory, knowledge, prompts, Code Studio, Create, built-in tools, MCP, and backup. Pro will only add planned extras later; it will not take current features away."),
      el("p", "muted", "There is no checkout, payment form, or wallet address in this build. AgentForge never asks for card details or crypto inside the app."));
    if (license.maskedKey) hero.append(el("p", "", `Saved key: ${license.maskedKey} · Status: ${planLabel()}. Only the masked key is stored on this device; the full key is never saved or exported.`));
    main.append(hero);

    const grid = el("div", "grid two");
    for (const [tier, title, note] of [
      ["free", "Included free", "Available now, with no account and no license key."],
      ["pro", "Planned Pro", "Prepared as entitlements only. These extras are not available or sold yet, and a key cannot unlock them until license verification is configured by A.R.J."]
    ]) {
      const card = el("section", "card");
      card.append(el("h3", "", title), el("p", "muted", note));
      const list = el("div", "feature-list");
      for (const feature of Core.FEATURE_CATALOG.filter((item) => item.tier === tier)) {
        const row = el("div", "feature-row");
        const text = el("div");
        text.append(el("strong", "", feature.label), el("p", "muted small", feature.description));
        row.append(text, el("span", entitlements[feature.id] ? "pill" : "pill red",
          entitlements[feature.id] ? "Included" : "Planned"));
        list.append(row);
      }
      card.append(list);
      grid.append(card);
    }
    main.append(grid);

    const licenseCard = el("section", "card");
    licenseCard.append(el("h3", "", "License key"),
      el("p", "muted", "Already received a key from A.R.J? Check it here. This validates the key format and checksum on this device only. It is not proof of purchase, and Pro unlocks only after real license verification is configured."));
    const keyInput = input("", "text", "AF-PRO-XXXX-XXXX-XXXX-XXXX");
    keyInput.autocomplete = "off"; keyInput.spellcheck = false; keyInput.maxLength = 64;
    keyInput.setAttribute("aria-describedby", "license-status");
    const status = el("p", "support-status", license.maskedKey
      ? `Current status: ${planLabel()} (${license.maskedKey}). Enter a different key to replace it, or remove the saved key below.`
      : "No license key is saved on this device. The Free plan is fully usable without one.");
    status.id = "license-status"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const submitKey = () => {
      const { result, license: next } = Core.licenseStateFromKey(keyInput.value);
      if (!result.ok) {
        keyInput.setAttribute("aria-invalid", "true");
        status.className = "support-status error"; status.textContent = result.message;
        keyInput.focus(); return;
      }
      state.support = { license: next };
      logActivity("support", "License key format checked; verification is pending.");
      save(true); render();
      toast("Key format is valid. Verification is pending; Free features are unaffected.", "success");
    };
    keyInput.addEventListener("input", () => keyInput.removeAttribute("aria-invalid"));
    keyInput.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); submitKey(); } });
    const licenseActions = el("div", "row");
    licenseActions.append(button("Check and save key", "primary-button", submitKey));
    if (license.maskedKey) {
      licenseActions.append(button("Remove saved key", "danger-button", () => confirmAction(
        "Remove saved key", "Remove the saved masked license key from this device? Free features stay available.", "Remove", () => {
          state.support = Core.defaultSupport();
          logActivity("support", "Saved license key removed.");
          save(true); render(); toast("Saved key removed. Free plan remains active.", "success");
        })));
    }
    licenseCard.append(field("License key", keyInput, "Format: AF-PRO-XXXX-XXXX-XXXX-XXXX. The full key is not stored or exported."), status, licenseActions);
    main.append(licenseCard);

    const sponsor = el("section", "card");
    sponsor.append(el("h3", "", "Sponsor and crypto support"),
      el("p", "muted", "Sponsor and crypto payment options are placeholders in this build. A.R.J has not published a sponsor link, checkout, or wallet address here yet, so these buttons stay disabled instead of sending you to an invented destination."));
    const sponsorButton = button("Sponsor link not configured yet", "secondary-button", () => {});
    sponsorButton.disabled = true;
    const cryptoButton = button("Crypto checkout not configured yet", "secondary-button", () => {});
    cryptoButton.disabled = true;
    const sponsorActions = el("div", "row");
    sponsorActions.append(sponsorButton, cryptoButton);
    sponsor.append(sponsorActions,
      el("p", "", "Safety: never send crypto to an address that claims to represent AgentForge unless A.R.J publishes it in an official release. This build publishes no wallet address."));
    main.append(sponsor);

    const help = el("section", "card");
    help.append(el("h3", "", "Get help"),
      el("p", "muted", "Start with the complete in-app guide. For the project and releases, use the official GitHub account below."));
    const github = el("a", "secondary-button support-link", "A.R.J on GitHub — github.com/ARJ-CODEX");
    github.href = config.githubUrl; github.target = "_blank"; github.rel = "noopener noreferrer";
    const helpActions = el("div", "row");
    helpActions.append(
      button("Read the in-app guide", "primary-button", () => {
        const guideButton = $(".arj-guide-button");
        if (guideButton) guideButton.click(); else toast("Guide is unavailable in this build.", "error");
      }),
      github);
    help.append(helpActions, el("p", "credit", "A.R.J"));
    main.append(help);
  }

  function renderSettings(main) {
    main.append(pageHead("Settings", "Providers, privacy, backup, and data controls.", [
      button("Add provider", "primary-button", () => { if (!atLimit(state.providers, Core.LIMITS.providers, "Provider")) editProvider(null); })
    ]));
    const warning = el("section", "card");
    warning.append(el("h3", "", "API key storage"), el("p", "", "API keys and MCP authorization headers are stored in this browser or app profile so providers can connect. They are excluded from exports, but anyone with access to this unlocked device profile may be able to read them. Use restricted keys and remove them when they are no longer needed."));
    main.append(warning);
    const grid = el("div", "grid two");
    for (const provider of state.providers) {
      const card = el("article", "card");
      card.append(el("h3", "", provider.name), el("p", "muted", `${provider.type} · ${provider.model}`), el("p", "", provider.baseUrl || "No network connection required."));
      const actions = el("div", "row");
      actions.append(button("Edit", "secondary-button compact", () => editProvider(provider)));
      if (provider.type !== "demo") {
        const testing = Boolean(activeRun && activeRun.kind === "provider-test");
        const testButton = button(testing ? "Testing…" : "Test connection", testing ? "secondary-button compact is-loading" : "secondary-button compact", () => testProvider(provider));
        testButton.disabled = testing;
        if (testing) testButton.setAttribute("aria-busy", "true");
        actions.append(testButton);
      }
      if (state.providers.length > 1) actions.append(button("Delete", "danger-button compact", () => confirmAction("Delete provider", `Delete ${provider.name}? Agents will move to another provider.`, "Delete", () => {
        state.providers = state.providers.filter((item) => item.id !== provider.id);
        for (const agent of state.agents) if (agent.providerId === provider.id) agent.providerId = state.providers[0].id;
        save(true); render(); toast("Provider deleted.", "success");
      })));
      card.append(actions);
      grid.append(card);
    }
    main.append(grid);
    const preferences = el("section", "card");
    preferences.append(el("h3", "", "Preferences"));
    const theme = select([["dark", "Dark — glossy black, gold, and red"], ["light", "Light — warm ivory, gold, and red"]], state.settings.theme);
    theme.setAttribute("aria-label", "Theme");
    theme.addEventListener("change", () => {
      state.settings.theme = theme.value === "light" ? "light" : "dark";
      save(true); render(); toast("Theme saved.", "success");
    });
    const motion = select([["system", "System — follow device setting"], ["full", "Full — animate menus and panels"], ["reduced", "Reduced — minimize animation"]], state.settings.motion || "system");
    motion.setAttribute("aria-label", "Motion and animation");
    motion.addEventListener("change", () => {
      state.settings.motion = ["full", "reduced"].includes(motion.value) ? motion.value : "system";
      save(true); render(); toast("Motion preference saved.", "success");
    });
    preferences.append(field("Theme", theme), field("Motion and animation", motion),
      el("p", "muted", "Motion is smooth and lightweight and respects reduced-motion choices. MCP tool calls always require explicit approval; this cannot be disabled."));
    const storageLine = el("p", "muted", "Local workspace size: calculating…");
    preferences.append(storageLine);
    try {
      const bytes = new Blob([JSON.stringify(state)]).size;
      storageLine.textContent = `Local workspace size: ${(bytes / 1024).toFixed(1)} KB in browser storage. Generated media bytes are stored separately in IndexedDB. Export a backup before large imports or device changes.`;
      if (navigator.storage && navigator.storage.estimate) {
        navigator.storage.estimate().then((estimate) => {
          if (estimate && estimate.quota) {
            storageLine.textContent += ` Browser quota estimate: ${(estimate.quota / 1048576).toFixed(0)} MB.`;
          }
        }).catch(() => {});
      }
    } catch { storageLine.textContent = "Local workspace size is unavailable in this browser."; }
    main.append(preferences);
    const data = el("section", "card");
    data.append(el("h3", "", "Backup and data"));
    const actions = el("div", "row");
    actions.append(
      button("Export backup", "primary-button", async () => {
        await hydrateMedia();
        download("agentforge-backup.json", JSON.stringify(Core.exportState(state), null, 2));
        logActivity("data", "Backup exported without secrets.");
        save(true); toast("Backup exported. Secrets were excluded.", "success");
      }),
      button("Import backup", "secondary-button", importBackup),
      button("Delete all local data", "danger-button", () => confirmAction("Delete all local data", "Delete agents, conversations, memory, knowledge, tasks, workflows, providers, MCP servers, media, prompts, code projects, saved license status, and activity from this device? This cannot be undone.", "Delete all", () => {
        resetWorkspace(Core.defaultState(), "All local data deleted.");
        toast("All local data deleted.", "success");
      }))
    );
    data.append(actions, el("p", "muted", "Imports are validated and capped. Imported API keys, MCP authorization headers, and license status are removed; exports exclude them too."));
    main.append(data);
    const pro = el("section", "card");
    pro.append(el("h3", "", "Pro / Support"),
      el("p", "", `Current plan: ${planLabel()}. Free includes every feature available today. License key, sponsor, and crypto options are prepared on the Pro / Support page; no checkout or wallet is configured in this build.`),
      button("Open Pro / Support", "primary-button", () => navigate("support")));
    main.append(pro);
    const about = el("section", "card");
    about.append(el("h3", "", "About AgentForge"), el("p", "", "AgentForge is a FORGE application by A.R.J. Android, Windows, web, and PWA builds share the same local workspace. Remote MCP uses Streamable HTTP; desktop stdio MCP servers require a bridge."), el("p", "", "Owner: A.R.J · https://github.com/ARJ-CODEX"), el("p", "credit", "A.R.J"));
    main.append(about);
  }
  function editProvider(existing) {
    const provider = existing || { name: "", type: "openai-compatible", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", apiKey: "", temperature: 0.7, maxTokens: 2048, timeoutMs: 60000 };
    const content = el("div");
    const name = input(provider.name, "text", "Provider name");
    const type = select([["openai-compatible", "OpenAI-compatible API"], ["ollama", "Ollama local / LAN"], ["demo", "Offline Demo"]], provider.type);
    const baseUrl = input(provider.baseUrl, "url", "https://api.example.com/v1 or http://localhost:11434");
    const model = input(provider.model, "text", "Model name");
    const apiKey = input(provider.apiKey, "password", "API key, if required");
    const temperature = input(provider.temperature, "number");
    temperature.step = "0.1"; temperature.min = "0"; temperature.max = "2";
    const maxTokens = input(provider.maxTokens, "number");
    maxTokens.min = "64"; maxTokens.max = "32768";
    const imageModel = input(provider.imageModel || "gpt-image-1", "text", "Image model");
    const audioModel = input(provider.audioModel || "gpt-4o-mini-tts", "text", "Audio model");
    const videoModel = input(provider.videoModel || "", "text", "Video model, if supported");
    const timeout = input(Math.round(provider.timeoutMs / 1000), "number");
    timeout.min = "5"; timeout.max = "300";
    content.append(
      field("Name", name), field("Type", type),
      field("Base URL", baseUrl, "OpenAI-compatible: include /v1 when required. Ollama example: http://localhost:11434."),
      field("Model", model), field("API key", apiKey, "Stored only on this device and excluded from exports."),
      field("Temperature", temperature), field("Maximum response tokens", maxTokens), field("Timeout (seconds)", timeout),
      field("Image model", imageModel), field("Audio model", audioModel), field("Video model", videoModel, "Leave empty when the provider does not support video generation.")
    );
    const snapshot = () => JSON.stringify([name.value, type.value, baseUrl.value, model.value, apiKey.value, temperature.value, maxTokens.value, timeout.value, imageModel.value, audioModel.value, videoModel.value]);
    const initial = snapshot();
    const row = el("div", "row");
    row.append(button("Cancel", "secondary-button", () => closeModal()), button("Save provider", "primary-button", () => {
      const cleanUrl = type.value === "demo" ? "" : Core.validHttpUrl(baseUrl.value.trim());
      if (!name.value.trim() || !model.value.trim() || (type.value !== "demo" && !cleanUrl)) { toast("Enter a name, model, and safe provider URL.", "error"); return; }
      const value = Core.normalizeProvider({
        id: existing ? existing.id : Core.id("provider"), name: name.value.trim(), type: type.value,
        baseUrl: cleanUrl, model: model.value.trim(), apiKey: apiKey.value,
        temperature: Number(temperature.value), maxTokens: Number(maxTokens.value), timeoutMs: Number(timeout.value) * 1000,
        imageModel: imageModel.value.trim(), audioModel: audioModel.value.trim(), videoModel: videoModel.value.trim()
      });
      if (existing) Object.assign(existing, value); else state.providers.push(value);
      logActivity("provider", `${existing ? "Updated" : "Added"} provider ${value.name}.`);
      save(true); closeModal(true); render(); toast("Provider saved.", "success");
    }));
    content.append(row);
    openModal(existing ? "Edit provider" : "Add provider", content, { isDirty: () => snapshot() !== initial });
  }
  async function testProvider(provider) {
    if (activeRun) { toast("Another run is already active.", "error"); return; }
    const controller = new AbortController();
    activeRun = { controller, status: `Testing ${provider.name}…`, kind: "provider-test" };
    render();
    try {
      const agent = { ...activeAgent(), providerId: provider.id, useMemory: false, useKnowledge: false };
      const reply = await runProvider(agent, { messages: [{ role: "user", content: "Reply with: OK" }] }, "Reply with: OK", controller.signal, () => {});
      toast(`Connection successful: ${reply.slice(0, 80)}`, "success");
      logActivity("provider", `Provider ${provider.name} connection test succeeded.`);
    } catch (error) {
      toast(controller.signal.aborted ? "Connection test cancelled." : error.message, "error");
    } finally {
      activeRun = null; save(true); render();
    }
  }
  function importBackup() {
    const picker = input("", "file");
    picker.accept = ".json,application/json";
    picker.addEventListener("change", async () => {
      const file = picker.files && picker.files[0];
      if (!file) return;
      if (file.size > Core.LIMITS.importBytes) { toast("Backup file is too large.", "error"); return; }
      try {
        const imported = Core.parseImport(await file.text());
        confirmAction("Replace local data", "Importing will replace the current local workspace. Secrets in the file will be removed. Continue?", "Import", () => {
          resetWorkspace(imported, "Backup imported.");
          toast("Backup imported.", "success");
        });
      } catch (error) { toast(error.message, "error"); }
    });
    picker.click();
  }
  function resetWorkspace(nextState, message) {
    workspaceEpoch++;
    cancelActiveRun();
    cancelMediaRun();
    if (codeRun) codeRun.controller.abort();
    codeRun = null; activeRun = null; mediaRun = null;
    clearTimeout(codeTimer);
    codeUi.proposal = null; codeUi.undoStack = []; codeUi.redoStack = []; codeUi.aiOutput = "";
    pendingCreatePrompt = "";
    searchTerms = {}; listLimits = {};
    seenMessageIds = new Set();
    while (modalStack.length) closeModal(true, true);
    state = nextState;
    try {
      localStorage.removeItem(DRAFT_KEY);
      const draftKeys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("agentforge.prompt-draft.")) draftKeys.push(key);
      }
      for (const key of draftKeys) localStorage.removeItem(key);
    } catch { /* Ignore unavailable storage. */ }
    logActivity("data", message);
    save(true);
    syncMediaStore();
    navigate("chat", false, true);
  }
  function cleanup() {
    if (disposed) return;
    disposed = true;
    cancelActiveRun();
    cancelMediaRun();
    if (codeRun) codeRun.controller.abort();
    codeRun = null;
    clearTimeout(codeTimer);
    for (const timer of downloadTimers) clearTimeout(timer);
    downloadTimers.clear();
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls.clear();
    if (activeRun && activeRun.client) activeRun.client.close();
    clearTimeout(saveTimer);
    clearTimeout(drawerTimer);
    clearTimeout(draftTimer);
    for (const timer of toastTimers) clearTimeout(timer);
    toastTimers.clear();
    while (modalStack.length) closeModal(true, true);
    closeDrawer();
    save(true);
  }
  function init() {
    const initial = location.hash.replace("#", "");
    if (VIEWS.some(([name]) => name === initial)) {
      currentView = initial;
      viewHistory = ["chat", initial].filter((view, index, list) => list.indexOf(view) === index);
    }
    history.replaceState({ agentForgeView: currentView }, "", `#${currentView}`);
    $("#menu-button").addEventListener("click", openDrawer);
    $("#drawer-backdrop").addEventListener("click", () => closeDrawer(true));
    $("#back-button").addEventListener("click", goBack);
    $("#new-chat-button").addEventListener("click", () => {
      if (currentView === "code" && codeDirtyFiles().length) { navigate("chat"); return; }
      state.settings.activeConversationId = "";
      activeConversation(true);
      save(true);
      navigate("chat");
      toast("New conversation ready.", "success");
    });
    window.addEventListener("popstate", (event) => {
      const view = event.state && event.state.agentForgeView;
      if (view && VIEWS.some(([name]) => name === view)) {
        if (currentView === "code" && view !== "code" && codeDirtyFiles().length) {
          history.pushState({ agentForgeView: "code" }, "", "#code");
          showChoice("Unsaved code changes", "Save code drafts before leaving Code Studio, discard them, or stay and keep editing.", [
            ["Stay", "primary-button", () => {}],
            ["Discard drafts", "danger-button", () => { discardCodeDrafts(); navigate(view, false, true); }],
            ["Save & leave", "secondary-button", () => { saveAllCodeFiles(); navigate(view, false, true); }]
          ]);
          return;
        }
        currentView = view;
        const existingIndex = viewHistory.lastIndexOf(view);
        if (existingIndex >= 0) viewHistory = viewHistory.slice(0, existingIndex + 1);
        else viewHistory.push(view);
        render("back");
      }
    });
    document.addEventListener("keydown", (event) => {
      if (currentView === "code" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); saveAllCodeFiles(); toast("Code saved locally.", "success"); return; }
      if (currentView === "code" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") { event.preventDefault(); quickOpenCodeFile(); return; }
      if (currentView === "code" && (event.ctrlKey || event.metaKey) && event.key === "`") { event.preventDefault(); codeUi.panel = "tools"; render(); return; }
      if (event.key === "Escape") {
        if (modalCleanup) modalCleanup.requestClose();
        else if ($(".sidebar").classList.contains("open")) closeDrawer(true);
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") save(true);
    });
    window.addEventListener("pagehide", cleanup);
    window.addEventListener("pageshow", (event) => {
      if (event.persisted && disposed) {
        disposed = false;
        render();
        processMediaQueue();
      }
    });
    window.addEventListener("beforeunload", () => save(true));
    window.matchMedia("(max-width: 900px)").addEventListener("change", syncDrawerAccessibility);
    if ("serviceWorker" in navigator && (location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("sw.js").then((registration) => {
          registration.addEventListener("updatefound", () => {
            const worker = registration.installing;
            if (!worker) return;
            worker.addEventListener("statechange", () => {
              if (worker.state === "installed" && navigator.serviceWorker.controller) {
                showChoice("Update available", "A new AgentForge version is ready. Reload now to use it? Unsaved code drafts are autosaved locally.", [
                  ["Later", "secondary-button", () => {}],
                  ["Reload now", "primary-button", () => {
                    let reloaded = false;
                    navigator.serviceWorker.addEventListener("controllerchange", () => {
                      if (!reloaded) { reloaded = true; location.reload(); }
                    });
                    worker.postMessage({ type: "SKIP_WAITING" });
                    setTimeout(() => { if (!reloaded) location.reload(); }, 1500);
                  }]
                ]);
              }
            });
          });
        }).catch(() => {});
      }, { once: true });
    }
    syncDrawerAccessibility();
    render("forward");
    hydrateMedia();
    if (corruptStateQuarantined) {
      toast("Stored workspace data was unreadable. A quarantined copy was kept in local storage and a clean workspace was started. Export a backup after checking your data.", "error");
    }
    processMediaQueue();
  }
  init();
})();
