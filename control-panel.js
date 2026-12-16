"use strict";
/* AgentForge Control section: safe browser + computer control.
   Desktop only for real control; web/Android shows honest limits.
   The agent tools browser_control / computer_control route here so every
   sensitive action gets a native main-process per-action approval dialog. */
(() => {
  const desktop = () => window.agentForgeDesktop && window.agentForgeDesktop.control;
  const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text != null) node.textContent = text; return node; };
  let status = { enabled: false, killed: false, mode: "ask", roots: [], active: false, platform: "web" };
  let audit = [];
  let lastScreenshot = "";
  let indicator = null;
  let statusKnown = false;

  function ensureIndicator() {
    if (indicator) return indicator;
    indicator = el("div", "control-indicator");
    indicator.hidden = true;
    indicator.setAttribute("role", "status");
    const label = el("strong", "", "● Control active");
    const stop = el("button", "control-stop", "Emergency stop");
    stop.type = "button";
    stop.addEventListener("click", () => emergencyStop());
    indicator.append(label, stop);
    document.body.append(indicator);
    return indicator;
  }
  function paintIndicator() {
    const node = ensureIndicator();
    node.hidden = !status.enabled;
    node.classList.toggle("is-active", Boolean(status.active));
    node.querySelector("strong").textContent = status.active ? "● Agent is controlling…" : `● Control enabled · ${status.mode}`;
  }
  async function refresh() {
    const api = desktop();
    if (!api) { statusKnown = false; paintIndicator(); return status; }
    try {
      const next = await api.status();
      if (!next || typeof next.enabled !== "boolean" || !["plan", "ask", "auto", "full"].includes(next.mode) || !Array.isArray(next.roots)) {
        throw new Error("Control status is invalid.");
      }
      status = next; statusKnown = true;
      try { audit = await api.audit(); } catch { audit = []; }
    } catch (error) {
      status = { ...status, enabled: false, active: false };
      statusKnown = false;
      paintIndicator();
      throw new Error("Control status could not be confirmed; control is disabled (fail-closed).");
    }
    paintIndicator();
    return status;
  }
  async function configure(options) {
    const api = desktop();
    if (!api) throw new Error("Browser and computer control requires AgentForge Desktop on Windows or Linux.");
    status = await api.configure(options); statusKnown = true;
    paintIndicator();
    return status;
  }
  async function emergencyStop() {
    const api = desktop();
    try {
      if (api) status = await api.emergencyStop();
      else status = { ...status, enabled: false, killed: true, active: false };
      statusKnown = Boolean(api);
    } catch {
      status = { ...status, enabled: false, killed: true, active: false };
      statusKnown = false;
    }
    paintIndicator();
    document.dispatchEvent(new CustomEvent("agentforge-control-changed"));
    return status;
  }
  async function execute(scope, action, args = {}) {
    const api = desktop();
    if (!api) throw new Error("Browser and computer control requires AgentForge Desktop on Windows or Linux. Phone/web cannot control the computer.");
    await refresh();
    if (!statusKnown || !status.enabled) throw new Error("Control session is disabled or unconfirmed. Open Control and enable it first.");
    try {
      // Approval is confirmed only by the native main-process dialog.
      // The renderer never sends an approval flag.
      const result = await api.execute({ scope, action, args });
      if (result && result.result && result.result.dataUrl) lastScreenshot = result.result.dataUrl;
      await refresh().catch(() => {});
      document.dispatchEvent(new CustomEvent("agentforge-control-changed"));
      return result;
    } catch (error) {
      await refresh().catch(() => {});
      throw error;
    }
  }
  function toolDefinitions() {
    if (!desktop()) return [];
    const tool = (name, description, properties, required) => ({
      type: "function",
      function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } }
    });
    const common = {
      action: { type: "string" }, tabId: { type: "string" }, url: { type: "string" },
      x: { type: "number" }, y: { type: "number" }, deltaX: { type: "number" }, deltaY: { type: "number" },
      text: { type: "string" }, key: { type: "string" }, button: { type: "string" }, double: { type: "boolean" }
    };
    return [
      tool("browser_control",
        "Control the AgentForge internal browser on desktop. Actions: status, tabs, navigate, back, forward, reload, stop, inspect, screenshot, click, type, key, scroll, close_tab, open_external. Sensitive actions need per-action user approval. Never type secrets, passwords, or payment details.",
        common, ["action"]),
      tool("computer_control",
        "Control the desktop computer where OS APIs allow. Actions: status, capabilities, screenshot, windows, focus_agentforge, launch_app, mouse_move, mouse_click, mouse_scroll, key, type, clipboard_read, clipboard_write, file_list, file_read, file_write, file_open. File actions are limited to user-configured folders. Sensitive actions need per-action user approval. Never type secrets or use lock/UAC/secure screens.",
        { ...common, app: { type: "string" }, path: { type: "string" }, displayIndex: { type: "number" } }, ["action"])
    ];
  }
  async function executeTool(name, args) {
    const scope = name === "computer_control" ? "computer" : "browser";
    const { action, ...rest } = args || {};
    const result = await execute(scope, String(action || "status"), rest);
    const payload = { ...result.result };
    if (payload.dataUrl) {
      payload.screenshot = "Captured and shown in the Control section. Image bytes are not sent to the provider.";
      delete payload.dataUrl;
    }
    return JSON.stringify(payload).slice(0, 20000);
  }

  function render(main, helpers = {}) {
    const toast = helpers.toast || (() => {});
    const mode = helpers.permissionMode || status.mode || "ask";
    main.replaceChildren();
    const wrap = el("section", "control-section");
    wrap.append(el("h2", "", "Browser & computer control"),
      el("p", "control-muted", desktop()
        ? "Desktop control is off until you enable a session. Plan is read-only, Ask approves every action, Auto / Safe allows safe status/navigation-history actions; agent navigate/inspect always ask, and Full Access still asks for sensitive actions."
        : "Real browser and computer control requires AgentForge Desktop on Windows or Linux. This web/phone build cannot control the computer and will not pretend otherwise."));

    const statusCard = el("div", "control-card");
    const statusText = el("p", "control-status", "Loading control status…");
    const modeSelect = el("select", "control-select");
    modeSelect.setAttribute("aria-label", "Control permission mode");
    for (const [value, label] of [["plan", "Plan — read-only"], ["ask", "Ask — approve every action"], ["auto", "Auto / Safe"], ["full", "Full Access — sensitive still asks"]]) {
      const option = el("option", "", label); option.value = value; modeSelect.append(option);
    }
    modeSelect.value = mode;
    const rootsInput = el("textarea", "control-roots");
    rootsInput.placeholder = "Allowed file folders, one absolute path per line (optional)";
    rootsInput.setAttribute("aria-label", "Allowed file folders");
    rootsInput.rows = 3;
    const enable = el("button", "primary-button", "Enable control session"); enable.type = "button";
    const disable = el("button", "secondary-button", "Disable"); disable.type = "button";
    const stop = el("button", "danger-button", "Emergency stop"); stop.type = "button";
    const row = el("div", "control-row"); row.append(enable, disable, stop);
    statusCard.append(el("h3", "", "Session & permissions"), statusText,
      el("label", "control-label", "Permission mode"), modeSelect,
      el("label", "control-label", "File scope"), rootsInput, row,
      el("p", "control-muted", "Emergency stop: button above, visible indicator, or Ctrl+Alt+Shift+Escape. Screenshots, clipboard read, typing, computer input, app launch, file read/write/open, navigation, and page inspection always need native per-action approval."));
    wrap.append(statusCard);

    const actions = el("div", "control-card");
    actions.append(el("h3", "", "Quick actions"));
    const grid = el("div", "control-grid");
    const quick = [
      ["Browser tabs", () => execute("browser", "tabs")],
      ["Browser screenshot", () => execute("browser", "screenshot", { tabId: "control" })],
      ["Computer screenshot", () => execute("computer", "screenshot")],
      ["Capabilities", () => execute("computer", "capabilities")],
      ["Window titles", () => execute("computer", "windows")],
      ["Focus AgentForge", () => execute("computer", "focus_agentforge")]
    ];
    const output = el("pre", "control-output", "No control action yet.");
    for (const [label, run] of quick) {
      const button = el("button", "secondary-button", label); button.type = "button";
      button.disabled = !desktop();
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { output.textContent = JSON.stringify((await run()).result, null, 2).slice(0, 8000); }
        catch (error) { output.textContent = error.message; toast(error.message, "error"); }
        button.disabled = !desktop(); paint();
      });
      grid.append(button);
    }
    const shot = el("img", "control-shot"); shot.alt = "Latest control screenshot"; shot.hidden = !lastScreenshot;
    if (lastScreenshot) shot.src = lastScreenshot;
    actions.append(grid, shot, output);
    wrap.append(actions);

    const auditCard = el("div", "control-card");
    const auditList = el("div", "control-audit");
    auditCard.append(el("h3", "", "Audit log"), el("p", "control-muted", "Redacted local log. Secrets and typed text are never recorded."), auditList);
    wrap.append(auditCard);
    wrap.append(el("p", "control-muted",
      "Limits: Windows lock/UAC/secure desktops and elevated windows can block input. Linux Wayland needs portal/helper permission (wtype/ydotool); X11 uses xdotool if installed. External window focus is not exposed by Electron, so only AgentForge focus and allowlisted app launch are offered."));

    function paint() {
      statusText.textContent = desktop()
        ? `${status.enabled ? "Enabled" : "Disabled"}${status.killed ? " · emergency stop active" : ""} · mode ${status.mode} · ${status.platform}${status.sessionType ? ` · ${status.sessionType}` : ""} · ${status.roots.length} file folder(s)`
        : "Unavailable on web/phone. Install AgentForge Desktop on Windows or Linux.";
      enable.disabled = !desktop() || status.enabled;
      disable.disabled = !desktop() || !status.enabled;
      stop.disabled = !desktop();
      if (document.activeElement !== rootsInput) rootsInput.value = status.roots.join("\n");
      if (lastScreenshot) { shot.src = lastScreenshot; shot.hidden = false; }
      auditList.replaceChildren(...audit.slice(-30).reverse().map((entry) =>
        el("p", "control-audit-row", `${new Date(entry.at).toLocaleTimeString()} · ${entry.scope} ${entry.action} · ${entry.effect}${entry.resource ? ` · ${String(entry.resource).replace(/([?&](?:api[_-]?key|access[_-]?token|auth|code|key|password|secret|session|token)=)[^&#\s]+/gi, "$1[redacted]")}` : ""}`)));
      if (!audit.length) auditList.append(el("p", "control-muted", "No control actions recorded yet."));
      paintIndicator();
    }
    enable.addEventListener("click", async () => {
      try {
        await configure({ enabled: true, mode: modeSelect.value, roots: rootsInput.value.split(/\n+/).map((line) => line.trim()).filter(Boolean) });
        toast("Control session enabled. Indicator is visible.", "success");
      } catch (error) { toast(error.message, "error"); }
      await refresh().catch(() => {}); paint();
    });
    disable.addEventListener("click", async () => { await configure({ enabled: false }).catch(() => {}); await refresh().catch(() => {}); paint(); });
    stop.addEventListener("click", async () => { await emergencyStop(); toast("Emergency stop active.", "error"); paint(); });
    modeSelect.addEventListener("change", async () => {
      if (!status.enabled) return;
      await configure({ mode: modeSelect.value }).catch((error) => toast(error.message, "error"));
      paint();
    });
    document.addEventListener("agentforge-control-changed", () => { refresh().catch(() => {}).then(paint); }, { once: true });
    main.append(wrap);
    refresh().catch(() => {}).then(paint);
  }

  const api = desktop();
  if (api && api.onEvent) api.onEvent((event) => {
    if (event && event.type === "indicator") { status = event.status; paintIndicator(); }
    if (event && event.type === "audit") { audit.push(event.record); if (audit.length > 500) audit.shift(); }
  });
  ensureIndicator();
  refresh().catch(() => {});
  window.AgentForgeControl = Object.freeze({ render, execute, executeTool, toolDefinitions, emergencyStop, status: () => ({ ...status }) });
})();
