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
    ["create", "Create", "Image, video, audio, and content studio", "✧"],
    ["prompts", "Prompts", "Saved prompt library and templates", "▣"],
    ["tools", "Tools & MCP", "Built-in tools and remote MCP servers", "⚙"],
    ["activity", "Activity", "Usage and local activity log", "↗"],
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
  let searchTerms = {};
  let listLimits = {};
  let saveTimer = 0;
  let toastTimers = new Set();
  let disposed = false;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return Core.normalizeState(raw ? JSON.parse(raw) : null);
    } catch {
      return Core.defaultState();
    }
  }
  function save(immediate = false) {
    const write = () => {
      saveTimer = 0;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
      catch { toast("Local storage is full or unavailable. Export a backup from Settings.", "error"); }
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
    const node = el("div", `toast ${type}`, message);
    $("#toast-root").append(node);
    const timer = setTimeout(() => { toastTimers.delete(timer); node.remove(); }, 4600);
    toastTimers.add(timer);
  }
  function logActivity(type, message) {
    state.activity.unshift({ id: Core.id("activity"), type, message: Core.str(message, 1000), createdAt: Date.now() });
    state.activity = state.activity.slice(0, Core.LIMITS.activity);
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
    nav.replaceChildren();
    for (const [view, label, , icon] of VIEWS) {
      const node = button("", "nav-button", () => navigate(view));
      node.append(el("span", "nav-icon", icon), el("span", "", label));
      if (view === currentView) node.setAttribute("aria-current", "page");
      nav.append(node);
    }
  }
  function navigate(view, push = true) {
    if (!VIEWS.some(([name]) => name === view)) view = "chat";
    currentView = view;
    if (push && viewHistory[viewHistory.length - 1] !== view) {
      viewHistory.push(view);
      history.pushState({ agentForgeView: view }, "", `#${view}`);
    }
    closeDrawer();
    render();
  }
  function goBack() {
    if (modalCleanup) { modalCleanup.requestClose(); return; }
    if (viewHistory.length > 1) {
      viewHistory.pop();
      currentView = viewHistory[viewHistory.length - 1];
      history.replaceState({ agentForgeView: currentView }, "", `#${currentView}`);
      render();
    } else {
      navigate("chat", false);
    }
  }
  function openDrawer() {
    $(".sidebar").classList.add("open");
    $("#drawer-backdrop").hidden = false;
    $("#menu-button").setAttribute("aria-expanded", "true");
  }
  function closeDrawer() {
    $(".sidebar").classList.remove("open");
    $("#drawer-backdrop").hidden = true;
    $("#menu-button").setAttribute("aria-expanded", "false");
  }
  function openModal(title, content, options = {}) {
    closeModal(true);
    const previouslyFocused = document.activeElement;
    const backdrop = el("div", "modal-backdrop");
    const modal = el("section", "modal");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", title);
    const head = el("div", "modal-head");
    const heading = el("div");
    heading.append(el("h2", "", title));
    if (options.subtitle) heading.append(el("p", "muted", options.subtitle));
    const actions = el("div", "row");
    const back = button("← Back", "text-button", () => requestClose());
    const close = button("✕", "icon-button", () => requestClose());
    close.setAttribute("aria-label", "Close dialog");
    actions.append(back, close);
    head.append(heading, actions);
    modal.append(head, content);
    backdrop.append(modal);
    $("#modal-root").append(backdrop);
    let closed = false;
    function requestClose() {
      if (options.isDirty && options.isDirty()) {
        showChoice("Unsaved changes", "You have unsaved changes. What would you like to do?", [
          ["Stay", "primary-button", () => {}],
          ["Discard changes", "danger-button", () => closeModal(true)]
        ], true);
        return;
      }
      closeModal(true);
    }
    function onKeydown(event) {
      if (event.key === "Escape") { event.preventDefault(); requestClose(); }
      if (event.key === "Tab") {
        const focusable = $$("button,input,select,textarea,a[href],[tabindex]:not([tabindex='-1'])", modal)
          .filter((node) => !node.disabled && node.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    backdrop.addEventListener("mousedown", (event) => { if (event.target === backdrop) requestClose(); });
    document.addEventListener("keydown", onKeydown, true);
    modalCleanup = {
      requestClose,
      close() {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKeydown, true);
        backdrop.remove();
        if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
      }
    };
    requestAnimationFrame(() => {
      const target = $("input,textarea,select,button", modal);
      if (target) target.focus();
    });
    return modal;
  }
  function closeModal(force = false) {
    if (!modalCleanup) return;
    if (!force) { modalCleanup.requestClose(); return; }
    const cleanup = modalCleanup;
    modalCleanup = null;
    cleanup.close();
  }
  function showChoice(title, message, choices, nested = false) {
    const previous = modalCleanup;
    const content = el("div");
    content.append(el("p", "", message));
    const row = el("div", "row");
    for (const [label, className, action] of choices) {
      row.append(button(label, className, () => {
        if (nested && previous) {
          const choiceCleanup = modalCleanup;
          modalCleanup = previous;
          choiceCleanup.close();
        } else closeModal(true);
        action();
      }));
    }
    content.append(row);
    const modal = openModal(title, content);
    if (nested && previous) {
      const choiceCleanup = modalCleanup;
      modalCleanup = {
        requestClose() {
          modalCleanup = previous;
          choiceCleanup.close();
        },
        close() { choiceCleanup.close(); }
      };
    }
    return modal;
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
  function render() {
    if (disposed) return;
    const [, title, subtitle] = VIEWS.find(([name]) => name === currentView) || VIEWS[0];
    $("#view-title").textContent = title;
    $("#view-subtitle").textContent = subtitle;
    renderNav();
    const main = $("#main");
    main.replaceChildren();
    const views = { chat: renderChat, agents: renderAgents, memory: renderMemory, knowledge: renderKnowledge, tasks: renderTasks, create: renderCreate, prompts: renderPrompts, tools: renderTools, activity: renderActivity, settings: renderSettings };
    views[currentView](main);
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
  async function fetchWithTimeout(url, options, timeoutMs, externalSignal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Request timed out.")), timeoutMs);
    const onAbort = () => controller.abort(externalSignal.reason);
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort(externalSignal.reason);
      else externalSignal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    }
  }
  async function runProvider(agent, conversation, prompt, signal, onStatus) {
    const provider = providerFor(agent);
    const context = contextFor(agent, prompt);
    if (provider.type === "demo") {
      onStatus("Working offline…");
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 350);
        signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason || new Error("Cancelled.")); }, { once: true });
      });
      return Core.demoReply(prompt, context);
    }
    if (!provider.baseUrl) throw new Error("Provider URL is missing or unsafe. Use HTTPS, or HTTP on localhost/private network.");
    const messages = [
      { role: "system", content: systemPrompt(agent, context) },
      ...conversation.messages.slice(-30).map((m) => ({ role: m.role === "tool" ? "assistant" : m.role, content: m.content }))
    ];
    onStatus(`Contacting ${provider.name}…`);
    let response;
    if (provider.type === "ollama") {
      response = await fetchWithTimeout(`${provider.baseUrl}/api/chat`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: provider.model, messages, stream: false, options: { temperature: provider.temperature, num_predict: provider.maxTokens } })
      }, provider.timeoutMs, signal);
    } else {
      const headers = { "Content-Type": "application/json" };
      if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
      response = await fetchWithTimeout(`${provider.baseUrl}/chat/completions`, {
        method: "POST", headers,
        body: JSON.stringify({ model: provider.model, messages, temperature: provider.temperature, max_tokens: provider.maxTokens })
      }, provider.timeoutMs, signal);
    }
    const text = await response.text();
    if (text.length > 5 * 1024 * 1024) throw new Error("Provider response is too large.");
    let data;
    try { data = JSON.parse(text); } catch { throw new Error("Provider returned invalid JSON."); }
    if (!response.ok) throw new Error(Core.str(data.error && data.error.message, 1000, `Provider returned HTTP ${response.status}.`));
    const content = provider.type === "ollama"
      ? data.message && data.message.content
      : data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (typeof content !== "string" || !content.trim()) throw new Error("Provider returned an empty response.");
    return Core.str(content, Core.LIMITS.text);
  }
  function renderChat(main) {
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
      empty.append(el("h3", "", "Start a conversation"), el("p", "", "Ask a question, calculate something, use memory and knowledge, or connect a provider and MCP tools in Settings."));
      messages.append(empty);
    } else {
      for (const message of conversation.messages.slice(-200)) {
        const node = el("article", `message ${message.role === "user" ? "user" : "assistant"}`);
        node.append(el("span", "meta", message.role === "user" ? "You" : agent.name), document.createTextNode(message.content));
        messages.append(node);
      }
    }
    if (activeRun) {
      const typing = el("div", "message assistant");
      const indicator = el("span", "typing");
      indicator.append(el("i"), el("i"), el("i"), el("span", "", activeRun.status || "Working…"));
      typing.append(indicator);
      messages.append(typing);
    }
    panel.append(messages);
    const composer = el("div", "composer");
    const draft = (() => { try { return localStorage.getItem(DRAFT_KEY) || ""; } catch { return ""; } })();
    const promptBox = textarea(draft, "Message your agent…");
    promptBox.setAttribute("aria-label", "Message");
    promptBox.addEventListener("input", () => {
      try { localStorage.setItem(DRAFT_KEY, promptBox.value.slice(0, 20000)); } catch { /* Draft persistence is best effort. */ }
    });
    promptBox.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(promptBox); }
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
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* Ignore unavailable storage. */ }
    save(true);
    const controller = new AbortController();
    activeRun = { controller, status: "Working…", kind: "chat" };
    render();
    try {
      const reply = await runProvider(agent, conversation, prompt, controller.signal, (status) => {
        if (activeRun) { activeRun.status = status; render(); }
      });
      conversation.messages.push({ id: Core.id("message"), role: "assistant", content: reply, createdAt: Date.now(), status: "complete" });
      state.usage.requests++;
      state.usage.estimatedTokens += Core.estimateTokens(prompt + reply);
      logActivity("chat", `${agent.name} answered a message.`);
      toast("Response complete.", "success");
    } catch (error) {
      const cancelled = controller.signal.aborted;
      conversation.messages.push({
        id: Core.id("message"), role: "assistant",
        content: cancelled ? "Request cancelled." : `Request failed: ${error.message || "Unknown error."}`,
        createdAt: Date.now(), status: cancelled ? "cancelled" : "error"
      });
      logActivity(cancelled ? "cancel" : "error", cancelled ? "Chat request cancelled." : `Chat request failed: ${error.message}`);
      toast(cancelled ? "Request cancelled." : error.message, cancelled ? "info" : "error");
    } finally {
      activeRun = null;
      conversation.updatedAt = Date.now();
      save(true);
      render();
    }
  }
  function cancelActiveRun() {
    if (activeRun) activeRun.controller.abort(new Error("Cancelled by user."));
  }

  function renderAgents(main) {
    main.append(pageHead("Agents", "Create specialist agents with separate instructions, providers, memory, knowledge, and tool access.", [
      button("New agent", "primary-button", () => editAgent(null))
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
      button("Add memory", "primary-button", () => editMemory(null))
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
      button("Add document", "primary-button", () => editDocument(null)),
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
      button("New task", "primary-button", () => editTask(null)),
      button("New workflow", "secondary-button", () => editWorkflow(null))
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
      const bar = el("span"); bar.style.width = `${job.progress}%`; progress.append(bar);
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
      image.src = asset.url; image.alt = asset.prompt || asset.title; image.loading = "lazy";
      image.style.maxWidth = "100%"; image.style.borderRadius = "14px";
      card.append(image);
    } else if (asset.kind === "video" && asset.url) {
      if (asset.mimeType === "image/svg+xml") {
        const image = el("img"); image.src = asset.url; image.alt = asset.prompt; image.loading = "lazy"; image.style.maxWidth = "100%";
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
      state.mediaAssets = state.mediaAssets.filter((item) => item.id !== asset.id); save(true); render(); toast("Media deleted.", "success");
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
    mediaRun = { controller, jobId: job.id };
    job.status = "running"; job.progress = 5; job.error = ""; job.updatedAt = Date.now();
    save(true); if (currentView === "create") render();
    try {
      const asset = await generateMedia(job, controller.signal, (progress) => {
        job.progress = Math.min(95, Math.max(job.progress, progress));
        job.updatedAt = Date.now();
        if (currentView === "create") render();
      });
      state.mediaAssets.unshift(asset);
      state.mediaAssets = state.mediaAssets.slice(0, Core.LIMITS.mediaAssets);
      job.assetId = asset.id; job.status = "complete"; job.progress = 100;
      state.usage.requests++;
      logActivity("create", `${job.kind} generation completed.`);
      toast("Generation complete.", "success");
    } catch (error) {
      job.status = controller.signal.aborted ? "cancelled" : "failed";
      job.error = controller.signal.aborted ? "Cancelled by user." : Core.str(error.message, 1000, "Generation failed.");
      job.progress = controller.signal.aborted ? job.progress : 0;
      logActivity(controller.signal.aborted ? "cancel" : "error", `${job.kind} generation ${job.status}.`);
      toast(job.error, "error");
    } finally {
      job.updatedAt = Date.now();
      mediaRun = null;
      save(true);
      if (currentView === "create") render();
      if (!disposed) processMediaQueue();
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
    const response = await fetchWithTimeout(safeUrl, { headers }, 120000, signal);
    if (!response.ok) throw new Error(`Media download returned HTTP ${response.status}.`);
    const blob = await response.blob();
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
      const response = await fetchWithTimeout(`${provider.baseUrl}/images/generations`, {
        method: "POST", headers,
        body: JSON.stringify({ model: provider.imageModel, prompt: job.negativePrompt ? `${job.prompt}\nAvoid: ${job.negativePrompt}` : job.prompt, size: job.size, response_format: "b64_json" })
      }, provider.timeoutMs, signal);
      const data = await parseProviderJson(response, "image");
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
      const response = await fetchWithTimeout(`${provider.baseUrl}/audio/speech`, {
        method: "POST", headers,
        body: JSON.stringify({ model: provider.audioModel, voice: job.voice, input: job.prompt, response_format: job.format === "wav" ? "wav" : "mp3" })
      }, provider.timeoutMs, signal);
      if (!response.ok) throw new Error(`Audio provider returned HTTP ${response.status}.`);
      const blob = await response.blob();
      const mimeType = Core.validateMediaResponse("audio", blob.type || response.headers.get("content-type"), blob.size);
      return { ...baseAsset, url: await blobToDataUrl(blob), text: "", mimeType, model: provider.audioModel };
    }
    if (job.kind === "video") {
      const response = await fetchWithTimeout(`${provider.baseUrl}/videos/generations`, {
        method: "POST", headers,
        body: JSON.stringify({ model: provider.videoModel, prompt: job.prompt, negative_prompt: job.negativePrompt, aspect_ratio: job.aspect, duration: job.duration, size: job.size })
      }, provider.timeoutMs, signal);
      const data = await parseProviderJson(response, "video");
      const item = data.data && data.data[0] || data;
      const url = item.url || item.video_url || item.output_url;
      if (!url) throw new Error("Video provider did not return a downloadable video URL. Asynchronous provider-specific polling is not supported by this endpoint.");
      const media = await fetchGeneratedMedia(url, "video", signal);
      return { ...baseAsset, ...media, text: "", model: provider.videoModel };
    }
    throw new Error("Unsupported generation type.");
  }
  async function parseProviderJson(response, kind) {
    const text = await response.text();
    if (text.length > Core.LIMITS.mediaBytes * 1.5) throw new Error(`${kind} provider response is too large.`);
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`${kind} provider returned invalid JSON.`); }
    if (!response.ok) throw new Error(Core.str(data.error && data.error.message, 1000, `${kind} provider returned HTTP ${response.status}.`));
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
      button("New prompt", "primary-button", () => editPrompt(null)),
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
    const initialValue = draft && typeof draft === "object" ? draft : existing || { title: "", body: "", category: "General", tags: [], favorite: false };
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
    openModal(existing ? "Edit prompt" : "New prompt", content, { isDirty: () => snapshot() !== initial });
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
        agent.instructions = filled.slice(0, 20000);
        save(true); navigate("agents"); toast(`Prompt applied to ${agent.name} instructions.`, "success");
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

  function renderTools(main) {
    main.append(pageHead("Tools & MCP", "Use safe built-in tools or connect remote MCP servers over Streamable HTTP.", [
      button("Add MCP server", "primary-button", () => editMcpServer(null))
    ]));
    const grid = el("div", "grid two");
    const calcCard = el("section", "card");
    const expression = input("", "text", "Example: sqrt(144) + 15% * 200");
    const calcResult = el("p", "code", "Result will appear here.");
    calcCard.append(el("h3", "", "Calculator"), field("Expression", expression), button("Calculate", "primary-button", () => {
      try { calcResult.textContent = String(Core.calculate(expression.value.replace(/(\d+(?:\.\d+)?)%/g, "($1/100)"))); state.usage.toolCalls++; logActivity("tool", "Calculator used."); save(); }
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
    const mcpHead = pageHead("Remote MCP servers", "Streamable HTTP only on Android and web. Desktop stdio servers require a separate bridge. Tool calls require approval when enabled.");
    main.append(mcpHead);
    if (!state.mcpServers.length) main.append(el("div", "empty", "No MCP servers connected yet."));
    const serverGrid = el("div", "grid two");
    for (const server of state.mcpServers) {
      const card = el("article", "card");
      card.append(el("h3", "", server.name), el("p", "muted", server.url || "Invalid URL"), el("p", "", `${server.tools.length} tools discovered`));
      const actions = el("div", "row");
      actions.append(
        button("Connect & list tools", "primary-button compact", () => connectMcp(server)),
        button("Edit", "secondary-button compact", () => editMcpServer(server)),
        button("Delete", "danger-button compact", () => confirmAction("Delete MCP server", `Delete ${server.name}?`, "Delete", () => { state.mcpServers = state.mcpServers.filter((item) => item.id !== server.id); save(true); render(); }))
      );
      card.append(actions);
      if (server.tools.length) {
        const list = el("div", "grid");
        for (const tool of server.tools.slice(0, 100)) {
          const item = el("div", "card");
          item.append(el("strong", "", tool.name), el("p", "muted", tool.description || "No description."));
          item.append(button("Call tool", "secondary-button compact", () => callMcpTool(server, tool)));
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
      if (state.settings.requireToolApproval) {
        showChoice("Approve MCP tool call", `Server: ${server.name}\nTool: ${tool.name}\nArguments: ${JSON.stringify(parsed).slice(0, 1000)}`, [
          ["Cancel", "secondary-button", () => {}],
          ["Approve & call", "primary-button", execute]
        ], true);
      } else execute();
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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function renderSettings(main) {
    main.append(pageHead("Settings", "Providers, privacy, backup, and data controls.", [
      button("Add provider", "primary-button", () => editProvider(null))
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
      if (provider.type !== "demo") actions.append(button("Test connection", "secondary-button compact", () => testProvider(provider)));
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
    const approval = checkbox("Require approval before MCP tool calls", state.settings.requireToolApproval);
    approval.box.addEventListener("change", () => { state.settings.requireToolApproval = approval.box.checked; save(true); toast("Preference saved.", "success"); });
    preferences.append(approval.label);
    main.append(preferences);
    const data = el("section", "card");
    data.append(el("h3", "", "Backup and data"));
    const actions = el("div", "row");
    actions.append(
      button("Export backup", "primary-button", () => {
        download("agentforge-backup.json", JSON.stringify(Core.exportState(state), null, 2));
        logActivity("data", "Backup exported without secrets.");
        save(true); toast("Backup exported. Secrets were excluded.", "success");
      }),
      button("Import backup", "secondary-button", importBackup),
      button("Delete all local data", "danger-button", () => confirmAction("Delete all local data", "Delete agents, conversations, memory, knowledge, tasks, workflows, providers, MCP servers, and activity from this device? This cannot be undone.", "Delete all", () => {
        cancelActiveRun();
        state = Core.defaultState();
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* Ignore unavailable storage. */ }
        save(true); navigate("chat", false); toast("All local data deleted.", "success");
      }))
    );
    data.append(actions, el("p", "muted", "Imports are validated and capped. Imported API keys and MCP authorization headers are removed."));
    main.append(data);
    const about = el("section", "card");
    about.append(el("h3", "", "About AgentForge"), el("p", "", "AgentForge is a FORGE application by A.R.J. Android, Windows, web, and PWA builds share the same local workspace. Remote MCP uses Streamable HTTP; desktop stdio MCP servers require a bridge."), el("p", "credit", "A.R.J"));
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
          cancelActiveRun();
          state = imported;
          logActivity("data", "Backup imported.");
          save(true); navigate("chat", false); toast("Backup imported.", "success");
        });
      } catch (error) { toast(error.message, "error"); }
    });
    picker.click();
  }
  function cleanup() {
    if (disposed) return;
    disposed = true;
    cancelActiveRun();
    cancelMediaRun();
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls.clear();
    if (activeRun && activeRun.client) activeRun.client.close();
    clearTimeout(saveTimer);
    for (const timer of toastTimers) clearTimeout(timer);
    toastTimers.clear();
    closeModal(true);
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
    $("#drawer-backdrop").addEventListener("click", closeDrawer);
    $("#back-button").addEventListener("click", goBack);
    $("#new-chat-button").addEventListener("click", () => {
      state.settings.activeConversationId = "";
      activeConversation(true);
      save(true);
      navigate("chat");
      toast("New conversation ready.", "success");
    });
    window.addEventListener("popstate", (event) => {
      const view = event.state && event.state.agentForgeView;
      if (view && VIEWS.some(([name]) => name === view)) {
        currentView = view;
        if (viewHistory[viewHistory.length - 1] !== view) viewHistory.push(view);
        render();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (modalCleanup) modalCleanup.requestClose();
        else if ($(".sidebar").classList.contains("open")) closeDrawer();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") save(true);
    });
    window.addEventListener("pagehide", cleanup);
    window.addEventListener("beforeunload", () => { cancelActiveRun(); save(true); });
    if ("serviceWorker" in navigator && (location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))) {
      window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}), { once: true });
    }
    render();
  }
  init();
})();
