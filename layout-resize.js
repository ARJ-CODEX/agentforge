"use strict";
/* Draggable desktop layout for AgentForge: left sidebar + right browser
   panel. Pointer capture + one CSS-variable write per animation frame,
   snap points on release, keyboard separator support, persisted widths.
   Mobile keeps the drawer and full-screen browser sheet unchanged. */
(() => {
  const STORAGE_KEY = "agentforge.layout.v1";
  const SIDES = {
    sidebar: { variable: "--sidebar-width", label: "Sidebar", def: 280, min: 220, max: 420,
      snaps: [220, 280, 340, 420], direction: 1 },
    browser: { variable: "--browser-panel-width", label: "Browser panel", def: 440, min: 340, max: 820,
      snaps: [360, 440, 560, 680, 820], direction: -1 }
  };
  const clampWidth = (side, value, viewportWidth = 1440) => {
    const cfg = SIDES[side];
    const cap = side === "browser" ? Math.min(cfg.max, Math.max(cfg.min, viewportWidth - 48)) : cfg.max;
    return Math.round(Math.min(cap, Math.max(cfg.min, Number(value) || cfg.def)));
  };
  const snapWidth = (side, value, viewportWidth = 1440) => {
    const width = clampWidth(side, value, viewportWidth);
    const near = SIDES[side].snaps
      .map((point) => clampWidth(side, point, viewportWidth))
      .find((point) => Math.abs(point - width) <= 18);
    return near === undefined ? width : near;
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { SIDES, clampWidth, snapWidth, STORAGE_KEY };
    return;
  }

  const state = { sidebar: SIDES.sidebar.def, browser: SIDES.browser.def,
    sidebarCollapsed: false, browserCollapsed: false };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    state.sidebar = clampWidth("sidebar", saved.sidebar, innerWidth);
    state.browser = clampWidth("browser", saved.browser, innerWidth);
    state.sidebarCollapsed = saved.sidebarCollapsed === true;
    state.browserCollapsed = saved.browserCollapsed === true;
  } catch { /* Layout persistence is optional. */ }
  const persist = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* optional */ }
  };
  const desktop = () => matchMedia("(min-width: 901px)").matches;
  const handles = {};
  let frame = 0, pending = null;

  function apply(side) {
    document.documentElement.style.setProperty(SIDES[side].variable, `${state[side]}px`);
    const handle = handles[side];
    if (handle) {
      handle.setAttribute("aria-valuenow", String(state[side]));
      handle.setAttribute("aria-valuemin", String(SIDES[side].min));
      handle.setAttribute("aria-valuemax", String(clampWidth(side, SIDES[side].max, innerWidth)));
      handle.setAttribute("aria-valuetext", `${SIDES[side].label} ${state[side]} pixels`);
      const tip = handle.querySelector(".layout-width-tip");
      if (tip) tip.textContent = `${state[side]}px`;
    }
  }
  function scheduleApply(side) {
    pending = side;
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; if (pending) apply(pending); pending = null; });
  }
  function setWidth(side, value, { snap = false, save = false, animate = false } = {}) {
    state[side] = snap ? snapWidth(side, value, innerWidth) : clampWidth(side, value, innerWidth);
    if (animate) apply(side); else scheduleApply(side);
    if (save) persist();
    return state[side];
  }
  function setCollapsed(side, collapsed) {
    if (side === "sidebar") {
      state.sidebarCollapsed = collapsed;
      document.body.classList.toggle("layout-sidebar-collapsed", collapsed && desktop());
      const expand = document.querySelector("#layout-sidebar-expand");
      if (expand) expand.hidden = !(collapsed && desktop());
      const sidebar = document.querySelector("#sidebar");
      if (sidebar) {
        if (collapsed && desktop()) { sidebar.setAttribute("inert", ""); sidebar.setAttribute("aria-hidden", "true"); }
        else if (desktop()) { sidebar.removeAttribute("inert"); sidebar.removeAttribute("aria-hidden"); }
      }
    } else {
      state.browserCollapsed = collapsed;
      const panel = document.querySelector("#browser-panel");
      if (panel) panel.classList.toggle("layout-collapsed", collapsed && desktop());
      const expand = panel && panel.querySelector(".layout-rail-expand");
      if (expand) expand.hidden = !(collapsed && desktop());
    }
    persist();
    window.dispatchEvent(new CustomEvent("agentforge:layout", { detail: { side, collapsed } }));
  }

  function makeHandle(side, host) {
    if (!host || host.querySelector(`.layout-handle-${side}`)) return handles[side];
    const cfg = SIDES[side];
    const handle = document.createElement("div");
    handle.className = `layout-resize-handle layout-handle-${side}`;
    handle.tabIndex = 0;
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-orientation", "vertical");
    handle.setAttribute("aria-label",
      `Resize ${cfg.label.toLowerCase()}. Drag, or use arrow keys. Double-click resets. Enter collapses or expands.`);
    handle.title = `Drag to resize ${cfg.label.toLowerCase()} · Double-click to reset`;
    const tip = document.createElement("span");
    tip.className = "layout-width-tip"; tip.textContent = `${state[side]}px`;
    const collapse = document.createElement("button");
    collapse.type = "button"; collapse.className = "layout-collapse-button";
    collapse.textContent = side === "sidebar" ? "‹" : "›";
    collapse.setAttribute("aria-label", `Collapse ${cfg.label.toLowerCase()}`);
    collapse.title = collapse.getAttribute("aria-label");
    collapse.addEventListener("pointerdown", (event) => event.stopPropagation());
    collapse.addEventListener("click", (event) => { event.stopPropagation(); setCollapsed(side, true); });
    handle.append(tip, collapse);
    host.append(handle);
    handles[side] = handle;
    apply(side);

    let drag = null;
    handle.addEventListener("pointerdown", (event) => {
      if (!desktop() || event.button > 0) return;
      if (side === "browser" && host.classList.contains("expanded")) return;
      event.preventDefault();
      try { handle.setPointerCapture(event.pointerId); } catch { /* Synthetic pointers may not be capturable. */ }
      drag = { id: event.pointerId, startX: event.clientX, startWidth: state[side] };
      handle.classList.add("dragging");
      document.body.classList.add("layout-dragging");
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const delta = (event.clientX - drag.startX) * cfg.direction;
      setWidth(side, drag.startWidth + delta);
    });
    const finish = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      drag = null;
      handle.classList.remove("dragging");
      document.body.classList.remove("layout-dragging");
      /* Animated snap: transitions return once dragging class is removed. */
      setWidth(side, state[side], { snap: true, save: true, animate: true });
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("dblclick", (event) => {
      event.preventDefault();
      setCollapsed(side, false);
      setWidth(side, cfg.def, { save: true, animate: true });
    });
    handle.addEventListener("keydown", (event) => {
      if (!desktop()) return;
      const step = event.shiftKey ? 50 : 10;
      let handled = true;
      if (event.key === "ArrowLeft") setWidth(side, state[side] - step * cfg.direction, { save: true, animate: true });
      else if (event.key === "ArrowRight") setWidth(side, state[side] + step * cfg.direction, { save: true, animate: true });
      else if (event.key === "Home") setWidth(side, cfg.min, { save: true, animate: true });
      else if (event.key === "End") setWidth(side, cfg.max, { save: true, animate: true });
      else if (event.key === "Enter" || event.key === " ") {
        const collapsed = side === "sidebar" ? state.sidebarCollapsed : state.browserCollapsed;
        setCollapsed(side, !collapsed);
      } else if (event.key === "0") setWidth(side, cfg.def, { save: true, animate: true });
      else handled = false;
      if (handled) event.preventDefault();
    });
    return handle;
  }

  function ensureSidebar() {
    const sidebar = document.querySelector("#sidebar");
    if (sidebar) makeHandle("sidebar", sidebar);
    if (!document.querySelector("#layout-sidebar-expand")) {
      const expand = document.createElement("button");
      expand.id = "layout-sidebar-expand"; expand.type = "button";
      expand.className = "layout-rail-expand"; expand.textContent = "›";
      expand.setAttribute("aria-label", "Expand sidebar"); expand.title = "Expand sidebar";
      expand.hidden = true;
      expand.addEventListener("click", () => setCollapsed("sidebar", false));
      document.body.append(expand);
    }
  }
  function ensureBrowser() {
    const panel = document.querySelector("#browser-panel");
    if (!panel) return;
    makeHandle("browser", panel);
    if (!panel.querySelector(".layout-rail-expand")) {
      const expand = document.createElement("button");
      expand.type = "button"; expand.className = "layout-rail-expand"; expand.textContent = "‹";
      expand.setAttribute("aria-label", "Expand browser panel"); expand.title = "Expand browser panel";
      expand.hidden = true;
      expand.addEventListener("click", () => setCollapsed("browser", false));
      panel.append(expand);
    }
    panel.classList.toggle("layout-collapsed", state.browserCollapsed && desktop());
    const expand = panel.querySelector(".layout-rail-expand");
    if (expand) expand.hidden = !(state.browserCollapsed && desktop());
  }
  function refresh() {
    ensureSidebar(); ensureBrowser();
    state.sidebar = clampWidth("sidebar", state.sidebar, innerWidth);
    state.browser = clampWidth("browser", state.browser, innerWidth);
    apply("sidebar"); apply("browser");
    document.body.classList.toggle("layout-sidebar-collapsed", state.sidebarCollapsed && desktop());
    const expand = document.querySelector("#layout-sidebar-expand");
    if (expand) expand.hidden = !(state.sidebarCollapsed && desktop());
  }
  apply("sidebar"); apply("browser");
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", refresh, { once: true });
  else refresh();
  /* Browser panel is created lazily by browser-panel.js. */
  new MutationObserver(() => { if (document.querySelector("#browser-panel")) ensureBrowser(); })
    .observe(document.body, { childList: true });
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(refresh, 120);
  }, { passive: true });
  window.AgentForgeLayout = Object.freeze({
    setWidth: (side, value) => setWidth(side, value, { save: true, animate: true }),
    reset: (side) => setWidth(side, SIDES[side].def, { save: true, animate: true }),
    setCollapsed,
    state: () => ({ ...state })
  });
})();
