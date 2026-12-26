"use strict";
/* AgentForge Ports section. Desktop-only system access goes through the
   narrow preload bridge. Web/Android stay honest: they can open a manually
   entered localhost URL in the side browser, but cannot list processes,
   start servers, forward ports, or create tunnels. */
(() => {
  const api = () => window.agentForgeDesktop && window.agentForgeDesktop.ports;
  let listeners = [], status = null, query = "", exposure = "all", message = "", messageKind = "";
  let lastToken = "", tokenTimer = 0, tokenShownAt = 0, busy = false, refreshTimer = 0, eventsBound = false, searchFocus = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, className, action) {
    const node = el("button", className || "secondary-button", label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }
  function field(label, control, hint) {
    const wrap = el("label", "ports-field");
    wrap.append(el("span", "", label), control);
    if (hint) wrap.append(el("small", "", hint));
    return wrap;
  }
  function input(type, placeholder, value = "") {
    const node = el("input", "ports-input");
    node.type = type; node.placeholder = placeholder; node.value = value;
    node.autocomplete = "off"; node.spellcheck = false;
    return node;
  }
  function select(options, value) {
    const node = el("select", "ports-input");
    for (const [optionValue, label] of options) {
      const option = el("option", "", label); option.value = optionValue; node.append(option);
    }
    node.value = value;
    return node;
  }
  function checkbox(label) {
    const wrap = el("label", "ports-check");
    const box = el("input"); box.type = "checkbox";
    wrap.append(box, el("span", "", label));
    return { wrap, box };
  }
  function setMessage(text, kind = "info") { message = text; messageKind = kind; }
  function hideToken() { lastToken = ""; tokenShownAt = 0; clearTimeout(tokenTimer); tokenTimer = 0; }
  function tokenVisible() {
    if (lastToken && Date.now() - tokenShownAt > 30000) hideToken();
    return Boolean(lastToken);
  }
  if (typeof document !== "undefined" && !window.__agentForgePortsTokenGuard) {
    window.__agentForgePortsTokenGuard = true;
    document.addEventListener("visibilitychange", () => { if (document.hidden) hideToken(); });
    window.addEventListener("blur", hideToken);
    window.addEventListener("pagehide", hideToken);
  }
  async function run(action, success) {
    if (busy) return;
    busy = true;
    try {
      const result = await action();
      if (success) setMessage(typeof success === "function" ? success(result) : success, "success");
      return result;
    } catch (error) {
      setMessage(error && error.message ? error.message : "Port action failed.", "error");
      return null;
    } finally { busy = false; }
  }
  function openLocal(port) {
    const url = `http://127.0.0.1:${Number(port)}`;
    if (window.AgentForgeBrowser && window.AgentForgeBrowser.open) window.AgentForgeBrowser.open(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  }
  function exposureLabel(value) {
    return value === "localhost" ? "Localhost only" : value === "all-interfaces" ? "All interfaces" : "Network interface";
  }
  function renderListeners(root, rerender) {
    const card = el("section", "card ports-card");
    const head = el("div", "ports-head");
    head.append(el("div", "", ""), button("Refresh ports", "primary-button", async () => {
      await run(async () => {
        const result = await api().list();
        listeners = result.listeners || [];
        if (!result.ok) throw new Error(result.error || result.permissionNote || "Port discovery failed.");
        if (result.permissionNote) setMessage(result.permissionNote, "info");
      }, "Listening ports refreshed.");
      rerender();
    }));
    head.firstChild.append(el("h3", "", "Listening ports"), el("p", "muted", "Local discovery only. Process owners may be hidden by OS permissions."));
    card.append(head);
    const tools = el("div", "ports-tools");
    const search = input("search", "Search port, process, address…", query);
    search.setAttribute("aria-label", "Search listening ports");
    search.addEventListener("input", () => {
      query = search.value;
      searchFocus = { start: search.selectionStart, end: search.selectionEnd };
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(rerender, 120);
    });
    if (searchFocus) {
      requestAnimationFrame(() => {
        if (!document.body.contains(search)) return;
        search.focus();
        try { search.setSelectionRange(searchFocus.start, searchFocus.end); } catch { /* Search inputs may reject ranges. */ }
        searchFocus = null;
      });
    }
    const filter = select([["all", "All exposure"], ["localhost", "Localhost only"], ["all-interfaces", "All interfaces"], ["network", "Network interface"]], exposure);
    filter.setAttribute("aria-label", "Filter by exposure");
    filter.addEventListener("change", () => { exposure = filter.value; rerender(); });
    tools.append(search, filter);
    card.append(tools);
    const visible = listeners.filter((item) => {
      const haystack = `${item.port} ${item.process} ${item.address} ${item.pid || ""}`.toLowerCase();
      return (!query || haystack.includes(query.toLowerCase())) && (exposure === "all" || item.exposure === exposure);
    }).slice(0, 200);
    if (!visible.length) card.append(el("p", "empty", listeners.length ? "No ports match this filter." : "No listening ports loaded yet. Select Refresh ports."));
    const list = el("div", "ports-list");
    for (const item of visible) {
      const row = el("article", "ports-row");
      const main = el("div", "ports-row-main");
      main.append(
        el("strong", "", `:${item.port}`),
        el("span", "", item.process || "Unknown process"),
        el("small", "", `${item.address} · ${exposureLabel(item.exposure)}${item.pid ? ` · PID ${item.pid}` : ""}`)
      );
      if (item.permissionNote) main.append(el("small", "ports-warning", item.permissionNote));
      const actions = el("div", "ports-actions");
      actions.append(
        button("Open", "secondary-button compact", () => openLocal(item.port)),
        button("Health", "secondary-button compact", async () => {
          const result = await run(() => api().health({ port: item.port, protocol: "http", path: "/" }));
          if (result) setMessage(result.ok
            ? `Port ${item.port} is healthy: HTTP ${result.status || "TCP"} in ${result.latencyMs} ms.`
            : `Port ${item.port} health check failed: ${result.error || `HTTP ${result.status}`}`, result.ok ? "success" : "error");
          rerender();
        }),
        button("Forward", "secondary-button compact", async () => {
          const result = await run(() => api().startForward({ targetPort: item.port, listenPort: 0, scope: "localhost" }),
            (value) => `Localhost forward ready: 127.0.0.1:${value.listenPort} → 127.0.0.1:${item.port}.`);
          if (result) await refreshStatus();
          rerender();
        })
      );
      row.append(main, actions);
      list.append(row);
    }
    card.append(list);
    root.append(card);
  }
  async function refreshStatus() {
    if (api()) status = await api().status();
  }
  function logsBlock(logs) {
    if (!logs || !logs.length) return el("p", "muted", "No logs yet.");
    const pre = el("pre", "ports-logs", logs.map((item) => `[${item.stream}] ${item.line}`).join("\n"));
    pre.tabIndex = 0;
    return pre;
  }
  function renderManaged(root, rerender) {
    const card = el("section", "card ports-card");
    const head = el("div", "ports-head");
    const copy = el("div");
    copy.append(el("h3", "", "Managed servers & forwards"),
      el("p", "muted", "Everything here is tracked. Kill switch stops servers, forwards, tunnels, sockets, and timers."));
    head.append(copy, button("Kill switch", "danger-button", async () => {
      if (!window.confirm("Stop every AgentForge-managed dev server, forward, and tunnel now?")) return;
      await run(() => api().killSwitch(), "Kill switch complete. No managed port processes remain.");
      hideToken(); await refreshStatus(); rerender();
    }));
    card.append(head);
    const servers = status?.servers || [], forwards = status?.forwards || [];
    if (!servers.length && !forwards.length) card.append(el("p", "empty", "Nothing is managed yet."));
    for (const server of servers) {
      const box = el("article", "ports-managed");
      box.append(el("strong", "", server.name),
        el("span", "ports-badge", server.status),
        el("p", "muted", `${server.command} · ${server.cwd}${server.port ? ` · http://127.0.0.1:${server.port}` : ""}`));
      const actions = el("div", "ports-actions");
      if (server.port) actions.append(button("Open", "secondary-button compact", () => openLocal(server.port)));
      actions.append(button("Stop server", "danger-button compact", async () => {
        await run(() => api().stopDevServer(server.id), "Dev server stopped.");
        await refreshStatus(); rerender();
      }));
      box.append(actions, logsBlock(server.logs));
      card.append(box);
    }
    for (const forward of forwards) {
      const box = el("article", "ports-managed");
      const title = forward.kind === "ssh-tunnel"
        ? `SSH tunnel ${forward.remoteHost}:${forward.remotePort} → 127.0.0.1:${forward.targetPort}`
        : `${forward.scope} ${forward.listenHost}:${forward.listenPort} → 127.0.0.1:${forward.targetPort}`;
      box.append(el("strong", "", title), el("span", "ports-badge", forward.status),
        el("p", "muted", `${forward.authRequired ? "Authentication required" : "Localhost only"}${forward.expiresAt ? ` · expires ${new Date(forward.expiresAt).toLocaleTimeString("en-GB")}` : ""} · ${forward.connections} connections`));
      const actions = el("div", "ports-actions");
      if (forward.scope === "localhost" && forward.listenPort) actions.append(button("Open", "secondary-button compact", () => openLocal(forward.listenPort)));
      actions.append(button("Revoke / stop", "danger-button compact", async () => {
        await run(() => api().stopForward(forward.id), "Forward revoked and stopped.");
        hideToken(); await refreshStatus(); rerender();
      }));
      box.append(actions);
      if (forward.logs?.length) box.append(logsBlock(forward.logs));
      card.append(box);
    }
    root.append(card);
  }
  function storedWorkspaceRoots() {
    try {
      const state = JSON.parse(localStorage.getItem("agentforge.v1") || "null") || {};
      const roots = [...((state.settings || {}).workspaceRoots || [])];
      for (const project of state.codeProjects || []) {
        roots.push(...(((project || {}).config || {}).workspaceRoots || []));
      }
      return roots.filter(Boolean).slice(0, 50);
    } catch { return []; }
  }
  function renderDevServer(root, rerender) {
    const card = el("section", "card ports-card");
    card.append(el("h3", "", "Start a dev server"),
      el("p", "muted", "Direct allowlisted command only, no shell operators. HOST is forced to 127.0.0.1 and PORT is set when provided."));
    const name = input("text", "Project name");
    const command = input("text", "npm run dev");
    const cwd = input("text", "/home/user/project or C:\\Users\\you\\project");
    const port = input("number", "3000");
    port.min = "1"; port.max = "65535";
    const approval = el("p", "muted", "A native main-process approval dialog will confirm this exact command.");
    const grid = el("div", "ports-grid");
    grid.append(field("Name", name), field("Command", command), field("Project folder", cwd), field("Port", port));
    card.append(grid, approval, button("Start dev server", "primary-button", async () => {
      const result = await run(() => api().startDevServer({
        name: name.value, command: command.value, cwd: cwd.value,
        port: Number(port.value) || 0, workspaceRoots: storedWorkspaceRoots()
      }), "Dev server started on localhost.");
      if (result) await refreshStatus();
      rerender();
    }));
    root.append(card);
  }
  function renderForward(root, rerender) {
    const card = el("section", "card ports-card ports-danger-zone");
    card.append(el("h3", "", "Forward or expose a local service"),
      el("p", "muted", "Default is localhost only. LAN/public creates an authenticated HTTP gateway: native approval, random token, 1–60 minute expiry, rate limits, audit, and revoke. Raw unauthenticated exposure is refused."));
    const target = input("number", "Target port, e.g. 3000");
    const listen = input("number", "Listen port (blank = automatic)");
    const scope = select([["localhost", "Localhost only (safe default)"], ["lan", "Private LAN — token required"], ["public", "Public network — token required"]], "localhost");
    const expiry = input("number", "Expiry minutes", "15");
    expiry.min = "1"; expiry.max = "60";
    const approval = el("p", "muted", "LAN/public exposure requires approval in a native main-process dialog.");
    const grid = el("div", "ports-grid");
    grid.append(field("Target localhost port", target), field("Listen port", listen), field("Scope", scope), field("Expiry (LAN/public)", expiry));
    card.append(grid, approval);
    if (tokenVisible()) {
      const tokenBox = el("div", "ports-token");
      tokenBox.append(el("strong", "", "Copy this token now — shown once, auto-hides in 30 seconds"),
        el("code", "", lastToken),
        el("p", "muted", "Use Authorization: Bearer TOKEN, X-AgentForge-Token, or append ?agentforge_token=TOKEN once to set a secure cookie."));
      tokenBox.append(
        button("Copy token", "secondary-button compact", async () => {
          await navigator.clipboard.writeText(lastToken);
          hideToken();
          setMessage("Gateway token copied and hidden.", "success"); rerender();
        }),
        button("Hide token", "secondary-button compact", () => {
          hideToken(); rerender();
        }));
      card.append(tokenBox);
    }
    card.append(button("Start forward", "primary-button", async () => {
      const result = await run(() => api().startForward({
        targetPort: Number(target.value), listenPort: Number(listen.value) || 0,
        scope: scope.value, expiresMinutes: Number(expiry.value)
      }), (value) => value.scope === "localhost"
        ? `Localhost forward ready on port ${value.listenPort}.`
        : `Authenticated ${value.scope} gateway ready on port ${value.listenPort}. Copy the token now.`);
      if (result?.token) {
        lastToken = result.token;
        tokenShownAt = Date.now();
        clearTimeout(tokenTimer);
        tokenTimer = setTimeout(() => { hideToken(); if (document.body.contains(root)) rerender(); }, 30000);
      }
      if (result) await refreshStatus();
      rerender();
    }));
    root.append(card);
  }
  function renderSsh(root, rerender) {
    const card = el("section", "card ports-card");
    card.append(el("h3", "", "SSH tunnel"),
      el("p", "muted", "Remote side binds to 127.0.0.1 only, so the tunnel is not unauthenticated public exposure. Approval and expiry are required."));
    const host = input("text", "server.example.com");
    const user = input("text", "SSH user (optional)");
    const remote = input("number", "Remote port");
    const target = input("number", "Local target port");
    const identity = input("text", "Identity file path (optional)");
    const expiry = input("number", "Expiry minutes", "30");
    const approval = el("p", "muted", "A native main-process approval dialog will confirm this SSH tunnel.");
    const grid = el("div", "ports-grid");
    grid.append(field("SSH host", host), field("SSH user", user), field("Remote localhost port", remote),
      field("Local target port", target), field("Identity file", identity), field("Expiry minutes", expiry));
    card.append(grid, approval, button("Start SSH tunnel", "primary-button", async () => {
      const result = await run(() => api().startSshTunnel({
        host: host.value, user: user.value, remotePort: Number(remote.value),
        targetPort: Number(target.value), identityFile: identity.value,
        expiresMinutes: Number(expiry.value)
      }), "SSH tunnel starting. Check managed status and logs.");
      if (result) await refreshStatus();
      rerender();
    }));
    root.append(card);
  }
  function renderAudit(root) {
    const card = el("section", "card ports-card");
    card.append(el("h3", "", "Port audit"),
      el("p", "muted", "Tokens and secrets are never written to this log."));
    const entries = status?.audit || [];
    if (!entries.length) card.append(el("p", "empty", "No port actions yet."));
    const list = el("div", "ports-audit");
    for (const entry of entries.slice(0, 50)) {
      list.append(el("p", "", `${new Date(entry.at).toLocaleTimeString("en-GB")} · ${entry.action} · ${entry.scope} · ${entry.decision}${entry.message ? ` · ${entry.message}` : ""}`));
    }
    card.append(list);
    root.append(card);
  }
  function renderFallback(root, rerender) {
    const card = el("section", "card ports-card");
    card.append(el("h3", "", "Desktop required for system ports"),
      el("p", "", "Web and Android cannot list system processes, start dev servers, forward ports, or create tunnels. Use AgentForge on Windows or Linux for those controls."),
      el("p", "muted", "You can still open a localhost service you already know in the side browser."));
    const port = input("number", "Localhost port, e.g. 3000");
    card.append(field("Localhost port", port), button("Open localhost service", "primary-button", () => {
      const value = Number(port.value);
      if (!Number.isInteger(value) || value < 1 || value > 65535) {
        setMessage("Enter a valid port from 1 to 65535.", "error"); rerender(); return;
      }
      openLocal(value);
    }));
    root.append(card);
  }
  function render(container) {
    const root = el("div", "ports-page");
    const rerender = () => render(container);
    container.replaceChildren(root);
    const hero = el("section", "card ports-hero");
    hero.append(el("h2", "", "System Ports"),
      el("p", "", "Find local services, open them in the side browser, run dev servers, and forward safely."),
      el("p", "ports-security", "Security default: localhost only. LAN/public needs native approval, token, expiry, rate limit, audit, and revoke."));
    root.append(hero);
    if (message) root.append(el("p", `ports-message ${messageKind}`, message));
    if (!api()) { renderFallback(root, rerender); return; }
    if (!eventsBound && api().onEvent) {
      eventsBound = true;
      api().onEvent(() => {
        refreshStatus().then(() => { if (document.body.contains(root)) rerender(); }).catch(() => {});
      });
    }
    renderListeners(root, rerender);
    renderManaged(root, rerender);
    renderDevServer(root, rerender);
    renderForward(root, rerender);
    renderSsh(root, rerender);
    renderAudit(root);
    if (!status) {
      refreshStatus().then(() => { if (document.body.contains(root)) rerender(); }).catch(() => {});
    }
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { exposureLabel };
    return;
  }
  window.AgentForgePorts = Object.freeze({ render });
})();
