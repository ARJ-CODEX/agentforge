"use strict";
/* AgentForge visual annotation. Marks are stored in normalized image
   coordinates (0..1000) so they stay exact across zoom, export, and chat
   attachment. The editor is local-only: nothing is uploaded until the user
   explicitly attaches the annotated PNG to a chat message. */
(() => {
  const TOOLS = ["arrow", "box", "circle", "pen", "marker", "text"];
  const COLORS = { red: "#e11d2e", gold: "#d4af37", black: "#111111", white: "#ffffff" };
  const MAX_MARKS = 200, MAX_POINTS = 2000, MAX_NOTE = 500;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));
  const round1 = (value) => Math.round(value * 10) / 10;

  function redactNote(value) {
    return String(value || "").slice(0, MAX_NOTE)
      .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted]")
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, "[redacted]")
      .replace(/https?:\/\/[^\s"']*(?:webhook|hooks\.)[^\s"']*/gi, "[redacted]")
      .replace(/\b(?:sk-ant|sk-proj|sk|gh[pousr]|github_pat|xox[baprs]|AKIA|ASIA|AIza|glpat|npm_|pypi-|rk_live|sk_live|whsec_)[-_A-Za-z0-9]{8,}\b/g, "[redacted]")
      .replace(/\b[A-Za-z0-9+/]{40,}={0,2}\b/g, "[redacted]")
      .replace(/([?&](?:api[_-]?key|access[_-]?token|auth|authorization|code|key|password|secret|session|sig|signature|token)=)[^&#\s"']+/gi, "$1[redacted]")
      .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|cookie|credential|password|passwd|private[_-]?key|secret|session|token)(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi, "$1$2[redacted]")
      .replace(/\b(Bearer|Basic)\s+\S+/gi, "$1 [redacted]");
  }
  // Strip PNG text/EXIF chunks (tEXt, iTXt, zTXt, eXIf, tIME) from a
  // data URL so attached/exported PNGs carry no embedded metadata.
  function stripPngMetadata(dataUrl) {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
    if (!match) return dataUrl;
    let binary;
    try { binary = atob(match[1]); } catch { return dataUrl; }
    if (binary.length < 8 || binary.charCodeAt(0) !== 0x89 || binary.slice(1, 4) !== "PNG") return dataUrl;
    const drop = new Set(["tEXt", "iTXt", "zTXt", "eXIf", "tIME"]);
    let out = binary.slice(0, 8); let offset = 8; let sawIend = false;
    while (offset + 12 <= binary.length) {
      const length = (binary.charCodeAt(offset) << 24) | (binary.charCodeAt(offset + 1) << 16) |
        (binary.charCodeAt(offset + 2) << 8) | binary.charCodeAt(offset + 3);
      const type = binary.slice(offset + 4, offset + 8);
      const end = offset + 12 + length;
      if (length < 0 || end > binary.length) return dataUrl;
      if (!drop.has(type)) out += binary.slice(offset, end);
      offset = end;
      if (type === "IEND") { sawIend = true; break; }
    }
    if (!sawIend) return dataUrl;
    return `data:image/png;base64,${btoa(out)}`;
  }
  function safePageUrl(value) {
    try {
      const url = new URL(String(value || ""));
      if (!["http:", "https:"].includes(url.protocol)) return "";
      url.username = ""; url.password = ""; url.search = ""; url.hash = "";
      return url.toString().slice(0, 500);
    } catch { return ""; }
  }
  function normalizePoint(raw) {
    if (!raw || typeof raw !== "object") return null;
    return { x: round1(clamp(raw.x, 0, 1000)), y: round1(clamp(raw.y, 0, 1000)) };
  }
  function normalizeMark(raw, index = 0) {
    if (!raw || typeof raw !== "object" || !TOOLS.includes(raw.type)) return null;
    const color = COLORS[raw.color] ? raw.color : "red";
    const mark = {
      id: String(raw.id || `mark-${index + 1}`).replace(/[^a-z0-9-]/gi, "").slice(0, 60) || `mark-${index + 1}`,
      type: raw.type, color,
      note: redactNote(raw.note),
      element: raw.element && typeof raw.element === "object" ? {
        label: redactNote(raw.element.label).slice(0, 200),
        selector: String(raw.element.selector || "").replace(/[^\w\s.#:[\]="'>+~*(),-]/g, "").slice(0, 300),
        role: String(raw.element.role || "").replace(/[^\w-]/g, "").slice(0, 60)
      } : null
    };
    if (raw.type === "pen") {
      mark.points = (Array.isArray(raw.points) ? raw.points : []).slice(0, MAX_POINTS).map(normalizePoint).filter(Boolean);
      if (mark.points.length < 2) return null;
    } else if (raw.type === "marker" || raw.type === "text") {
      mark.at = normalizePoint(raw.at); if (!mark.at) return null;
      if (raw.type === "marker") mark.number = Math.round(clamp(raw.number, 1, 999)) || index + 1;
      if (raw.type === "text" && !mark.note) return null;
    } else {
      mark.from = normalizePoint(raw.from); mark.to = normalizePoint(raw.to);
      if (!mark.from || !mark.to) return null;
    }
    return mark;
  }
  function createDocument(input = {}) {
    const width = Math.round(clamp(input.width, 1, 20000)) || 1;
    const height = Math.round(clamp(input.height, 1, 20000)) || 1;
    const marks = (Array.isArray(input.marks) ? input.marks : []).slice(0, MAX_MARKS)
      .map((mark, index) => normalizeMark(mark, index)).filter(Boolean);
    return {
      version: 1,
      source: ["browser", "image", "screenshot"].includes(input.source) ? input.source : "image",
      title: redactNote(input.title).slice(0, 200),
      pageUrl: safePageUrl(input.pageUrl),
      width, height,
      viewport: input.viewport && typeof input.viewport === "object" ? {
        width: Math.round(clamp(input.viewport.width, 0, 20000)),
        height: Math.round(clamp(input.viewport.height, 0, 20000)),
        devicePixelRatio: clamp(input.viewport.devicePixelRatio, 0, 8) || 1,
        zoom: clamp(input.viewport.zoom, 0.1, 5) || 1
      } : null,
      marks
    };
  }
  function pixelPoint(point, doc) {
    return { x: Math.round(point.x / 1000 * doc.width), y: Math.round(point.y / 1000 * doc.height) };
  }
  function describeMark(mark, doc) {
    const base = { id: mark.id, type: mark.type, color: mark.color, note: mark.note, element: mark.element };
    if (mark.type === "pen") {
      const xs = mark.points.map((p) => p.x), ys = mark.points.map((p) => p.y);
      base.bounds1000 = { x: Math.min(...xs), y: Math.min(...ys), width: round1(Math.max(...xs) - Math.min(...xs)), height: round1(Math.max(...ys) - Math.min(...ys)) };
      base.points1000 = mark.points;
    } else if (mark.at) {
      base.at1000 = mark.at; base.atPx = pixelPoint(mark.at, doc);
      if (mark.number) base.number = mark.number;
    } else {
      base.from1000 = mark.from; base.to1000 = mark.to;
      base.fromPx = pixelPoint(mark.from, doc); base.toPx = pixelPoint(mark.to, doc);
      base.bounds1000 = { x: Math.min(mark.from.x, mark.to.x), y: Math.min(mark.from.y, mark.to.y),
        width: round1(Math.abs(mark.to.x - mark.from.x)), height: round1(Math.abs(mark.to.y - mark.from.y)) };
    }
    return base;
  }
  function structuredContext(docInput) {
    const doc = createDocument(docInput);
    return {
      kind: "agentforge-visual-annotation", version: 1,
      instruction: "Edit exactly the marked locations. Coordinates are normalized 0-1000 across the attached image; atPx/fromPx/toPx are image pixels.",
      source: doc.source, title: doc.title, pageUrl: doc.pageUrl,
      image: { width: doc.width, height: doc.height }, viewport: doc.viewport,
      marks: doc.marks.map((mark) => describeMark(mark, doc))
    };
  }
  function contextText(docInput) {
    const context = structuredContext(docInput);
    const lines = context.marks.map((mark) => {
      const where = mark.at1000 ? `at (${mark.at1000.x}, ${mark.at1000.y})`
        : `from (${mark.from1000?.x ?? mark.bounds1000.x}, ${mark.from1000?.y ?? mark.bounds1000.y}) to (${mark.to1000?.x ?? round1(mark.bounds1000.x + mark.bounds1000.width)}, ${mark.to1000?.y ?? round1(mark.bounds1000.y + mark.bounds1000.height)})`;
      return `- ${mark.number ? `#${mark.number} ` : ""}${mark.type} ${where}${mark.note ? `: ${mark.note}` : ""}${mark.element?.label ? ` [element: ${mark.element.label}]` : ""}`;
    });
    return [
      "Visual annotation: edit exactly the marked locations in the attached image.",
      context.pageUrl ? `Page: ${context.pageUrl}` : "",
      `Image: ${context.image.width}x${context.image.height}; coordinates below are normalized 0-1000.`,
      ...lines,
      "",
      "Structured annotation JSON:",
      JSON.stringify(context)
    ].filter(Boolean).join("\n").slice(0, 60000);
  }
  function createHistory(initial = []) {
    let past = [], present = initial.slice(), future = [];
    return {
      get marks() { return present; },
      get canUndo() { return past.length > 0; },
      get canRedo() { return future.length > 0; },
      commit(next) { past.push(present); if (past.length > 100) past.shift(); present = next.slice(0, MAX_MARKS); future = []; return present; },
      undo() { if (!past.length) return present; future.push(present); present = past.pop(); return present; },
      redo() { if (!future.length) return present; past.push(present); present = future.pop(); return present; },
      clear() { return this.commit([]); }
    };
  }
  function drawMark(ctx, mark, width, height) {
    const sx = width / 1000, sy = height / 1000;
    const unit = Math.max(2, Math.min(width, height) / 220);
    ctx.save();
    ctx.strokeStyle = COLORS[mark.color] || COLORS.red;
    ctx.fillStyle = COLORS[mark.color] || COLORS.red;
    ctx.lineWidth = unit; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = unit * 0.7;
    if (mark.type === "pen") {
      ctx.beginPath();
      mark.points.forEach((point, index) => index ? ctx.lineTo(point.x * sx, point.y * sy) : ctx.moveTo(point.x * sx, point.y * sy));
      ctx.stroke();
    } else if (mark.type === "marker") {
      const x = mark.at.x * sx, y = mark.at.y * sy, radius = unit * 5.2;
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = unit * 0.7; ctx.stroke();
      ctx.fillStyle = mark.color === "white" || mark.color === "gold" ? "#111111" : "#ffffff";
      ctx.font = `700 ${radius * 1.05}px system-ui, sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(mark.number || 1), x, y + radius * 0.04);
    } else if (mark.type === "text") {
      const x = mark.at.x * sx, y = mark.at.y * sy;
      ctx.font = `700 ${Math.max(14, unit * 6)}px system-ui, sans-serif`;
      const label = mark.note.slice(0, 80);
      const textWidth = ctx.measureText(label).width;
      const boxWidth = Math.min(width - x - 8, textWidth + unit * 6);
      ctx.fillStyle = "rgba(10,10,14,.88)";
      ctx.beginPath(); ctx.roundRect(x, y, Math.max(60, boxWidth), unit * 10, unit * 2); ctx.fill();
      ctx.strokeStyle = COLORS[mark.color] || COLORS.red; ctx.stroke();
      ctx.shadowBlur = 0; ctx.fillStyle = "#ffffff"; ctx.textBaseline = "middle";
      ctx.fillText(label, x + unit * 3, y + unit * 5.2, Math.max(40, boxWidth - unit * 6));
    } else {
      const x1 = mark.from.x * sx, y1 = mark.from.y * sy, x2 = mark.to.x * sx, y2 = mark.to.y * sy;
      ctx.beginPath();
      if (mark.type === "box") ctx.roundRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1), unit * 1.5);
      else if (mark.type === "circle") ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
      else { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
      if (mark.type === "arrow") {
        const angle = Math.atan2(y2 - y1, x2 - x1), head = unit * 6;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(angle - 0.45), y2 - head * Math.sin(angle - 0.45));
        ctx.lineTo(x2 - head * Math.cos(angle + 0.45), y2 - head * Math.sin(angle + 0.45));
        ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  }
  function renderAnnotated(image, docInput, maxDimension = 1600) {
    const doc = createDocument(docInput);
    const scale = Math.min(1, maxDimension / Math.max(doc.width, doc.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(doc.width * scale));
    canvas.height = Math.max(1, Math.round(doc.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const mark of doc.marks) drawMark(ctx, mark, canvas.width, canvas.height);
    return canvas;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { TOOLS, COLORS, MAX_MARKS, redactNote, stripPngMetadata, safePageUrl, normalizeMark,
      createDocument, structuredContext, contextText, createHistory };
    return;
  }

  let overlay = null, state = null;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, className, action) => {
    const node = el("button", className, label); node.type = "button";
    node.setAttribute("aria-label", label); node.addEventListener("click", action); return node;
  };

  function closeEditor(force = false) {
    if (!overlay) return;
    if (!force && state && state.history.marks.length && !state.attached &&
        !window.confirm("Close annotation without attaching it to chat?")) return;
    cancelAnimationFrame(state?.frame || 0);
    state?.resizeObserver?.disconnect?.();
    overlay.remove(); overlay = null;
    if (state?.objectUrl) URL.revokeObjectURL(state.objectUrl);
    state?.lastFocus?.focus?.();
    state = null;
  }
  function currentDocument() {
    return createDocument({ ...state.meta, width: state.image.naturalWidth, height: state.image.naturalHeight,
      marks: state.history.marks });
  }
  function draw() {
    if (!state) return;
    cancelAnimationFrame(state.frame);
    state.frame = requestAnimationFrame(() => {
      const { canvas, image } = state;
      const stageRect = canvas.parentElement.getBoundingClientRect();
      const fit = Math.min((stageRect.width - 24) / image.naturalWidth, (stageRect.height - 24) / image.naturalHeight);
      canvas.style.width = `${Math.max(1, Math.floor(image.naturalWidth * fit))}px`;
      canvas.style.height = `${Math.max(1, Math.floor(image.naturalHeight * fit))}px`;
      const rect = canvas.getBoundingClientRect();
      const drawKey = JSON.stringify([Math.round(rect.width), Math.round(rect.height), state.history.marks, state.draft, state.keyboardCursor, state.tool, state.color]);
      if (drawKey === state.lastDrawKey) return;
      state.lastDrawKey = drawKey;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(rect.width * ratio));
      const height = Math.max(1, Math.round(rect.height * ratio));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      for (const mark of state.history.marks) drawMark(ctx, mark, width, height);
      if (state.draft) drawMark(ctx, state.draft, width, height);
      if (state.keyboardCursor) {
        const x = state.keyboardCursor.x / 1000 * width, y = state.keyboardCursor.y / 1000 * height;
        ctx.save(); ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2);
        ctx.moveTo(x - 18, y); ctx.lineTo(x + 18, y); ctx.moveTo(x, y - 18); ctx.lineTo(x, y + 18); ctx.stroke(); ctx.restore();
      }
      syncControls();
    });
  }
  function syncControls() {
    if (!overlay || !state) return;
    overlay.querySelector("[data-annotate-undo]").disabled = !state.history.canUndo;
    overlay.querySelector("[data-annotate-redo]").disabled = !state.history.canRedo;
    overlay.querySelector("[data-annotate-clear]").disabled = !state.history.marks.length;
    overlay.querySelectorAll("[data-annotate-tool]").forEach((node) =>
      node.setAttribute("aria-pressed", String(node.dataset.annotateTool === state.tool)));
    overlay.querySelectorAll("[data-annotate-color]").forEach((node) =>
      node.setAttribute("aria-pressed", String(node.dataset.annotateColor === state.color)));
    const list = overlay.querySelector(".annotate-notes");
    list.replaceChildren();
    if (!state.history.marks.length) list.append(el("p", "annotate-empty", "No marks yet. Choose Arrow, then drag on the image."));
    state.history.marks.forEach((mark, index) => {
      const row = el("div", "annotate-note-row");
      const label = el("button", "annotate-note-label",
        `${index + 1}. ${mark.type}${mark.number ? ` #${mark.number}` : ""}${mark.note ? ` — ${mark.note}` : ""}`);
      label.type = "button";
      label.addEventListener("click", () => { state.selectedId = mark.id; state.noteInput.value = mark.note || ""; state.noteInput.focus(); });
      const remove = button(`Delete mark ${index + 1}`, "annotate-small-button", () => {
        state.history.commit(state.history.marks.filter((item) => item.id !== mark.id)); draw();
      });
      remove.textContent = "Delete";
      row.append(label, remove); list.append(row);
    });
    state.status.textContent = `${state.history.marks.length} mark${state.history.marks.length === 1 ? "" : "s"} · coordinates are saved exactly for the agent.`;
  }
  function pointFromEvent(event) {
    const rect = state.canvas.getBoundingClientRect();
    return { x: round1(clamp((event.clientX - rect.left) / rect.width * 1000, 0, 1000)),
      y: round1(clamp((event.clientY - rect.top) / rect.height * 1000, 0, 1000)) };
  }
  function nextMarkerNumber() {
    return state.history.marks.filter((mark) => mark.type === "marker").length + 1;
  }
  function commitDraft() {
    if (!state.draft) return;
    const draft = state.draft; state.draft = null;
    if ((draft.type === "arrow" || draft.type === "box" || draft.type === "circle") &&
        Math.hypot(draft.to.x - draft.from.x, draft.to.y - draft.from.y) < 4) { draw(); return; }
    if (state.history.marks.length >= MAX_MARKS) { state.status.textContent = `Mark limit reached (${MAX_MARKS}).`; draw(); return; }
    state.history.commit([...state.history.marks, draft]);
    state.selectedId = draft.id;
    state.noteInput.value = draft.note || "";
    draw();
  }
  function beginMark(point) {
    const id = `mark-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    if (state.tool === "marker") {
      state.draft = { id, type: "marker", color: state.color, at: point, number: nextMarkerNumber(), note: "" };
      commitDraft(); return;
    }
    if (state.tool === "text") {
      const note = state.noteInput.value.trim();
      if (!note) { state.status.textContent = "Write the text note first, then tap its location."; state.noteInput.focus(); return; }
      state.draft = { id, type: "text", color: state.color, at: point, note };
      commitDraft(); return;
    }
    if (state.tool === "pen") state.draft = { id, type: "pen", color: state.color, points: [point], note: "" };
    else state.draft = { id, type: state.tool, color: state.color, from: point, to: point, note: "" };
    draw();
  }
  function moveMark(point) {
    if (!state.draft) return;
    if (state.draft.type === "pen") {
      const last = state.draft.points[state.draft.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) >= 2 && state.draft.points.length < MAX_POINTS) state.draft.points.push(point);
    } else state.draft.to = point;
    draw();
  }
  function exportPng(download = true) {
    const canvas = renderAnnotated(state.image, currentDocument(), 2000);
    const dataUrl = stripPngMetadata(canvas.toDataURL("image/png"));
    if (download) {
      const link = el("a"); link.href = dataUrl; link.download = "agentforge-annotated.png";
      document.body.append(link); link.click(); link.remove();
    }
    return { canvas, dataUrl };
  }
  function attachToChat() {
    if (!state.history.marks.length) { state.status.textContent = "Add at least one mark before attaching."; return; }
    let canvas = renderAnnotated(state.image, currentDocument(), 1600);
    let dataUrl = stripPngMetadata(canvas.toDataURL("image/png"));
    if (dataUrl.length > 1600000) {
      canvas = renderAnnotated(state.image, currentDocument(), 1200);
      dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    }
    if (dataUrl.length > 1600000) {
      canvas = renderAnnotated(state.image, currentDocument(), 900);
      dataUrl = canvas.toDataURL("image/jpeg", 0.76);
    }
    const doc = currentDocument();
    const attachment = {
      id: `attachment-annotation-${Date.now().toString(36)}`,
      name: "annotated-edit-location.png", mime: dataUrl.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png",
      kind: "image", size: Math.round(dataUrl.length * 0.75),
      extractedText: contextText(doc), previewDataUrl: dataUrl,
      width: doc.width, height: doc.height, pageCount: 0, entryCount: 0,
      warnings: ["Annotated screenshot attached by the user. Check it does not contain private information before sending."],
      createdAt: Date.now()
    };
    window.dispatchEvent(new CustomEvent("agentforge:annotation-attachment", { detail: { attachment, annotation: structuredContext(doc) } }));
    state.attached = true;
    closeEditor(true);
  }
  function openEditor(image, meta = {}, objectUrl = "") {
    closeEditor(true);
    const lastFocus = document.activeElement;
    overlay = el("section", "annotate-overlay");
    overlay.setAttribute("role", "dialog"); overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Annotate image for the agent");
    const header = el("header", "annotate-header");
    header.append(el("div", "", ""), button("Close annotation", "annotate-icon-button", () => closeEditor()));
    header.firstChild.append(el("strong", "", "Mark the exact edit location"),
      el("p", "", "Arrow, box, circle, pen, numbered marker, or text. The agent receives the PNG plus exact coordinates."));
    const toolbar = el("div", "annotate-toolbar");
    toolbar.setAttribute("role", "toolbar"); toolbar.setAttribute("aria-label", "Annotation tools");
    const toolLabels = { arrow: "↗ Arrow", box: "▭ Box", circle: "○ Circle", pen: "✎ Pen", marker: "① Marker", text: "T Text" };
    for (const tool of TOOLS) {
      const node = button(toolLabels[tool], "annotate-tool", () => { state.tool = tool; syncControls(); state.canvas.focus(); });
      node.dataset.annotateTool = tool; toolbar.append(node);
    }
    for (const color of Object.keys(COLORS)) {
      const node = button(`${color} color`, `annotate-color annotate-color-${color}`, () => { state.color = color; syncControls(); });
      node.dataset.annotateColor = color; node.textContent = ""; toolbar.append(node);
    }
    const undo = button("Undo", "annotate-tool", () => { state.history.undo(); draw(); }); undo.dataset.annotateUndo = "";
    const redo = button("Redo", "annotate-tool", () => { state.history.redo(); draw(); }); redo.dataset.annotateRedo = "";
    const clear = button("Clear", "annotate-tool", () => { state.history.clear(); draw(); }); clear.dataset.annotateClear = "";
    toolbar.append(undo, redo, clear);
    const stage = el("div", "annotate-stage");
    const canvas = el("canvas", "annotate-canvas");
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Annotation canvas. Drag to draw. Keyboard: arrow keys move, Enter starts or finishes a mark, A arrow, B box, C circle, P pen, M marker, T text, Control Z undo.");
    stage.append(canvas);
    const side = el("aside", "annotate-side");
    const noteLabel = el("label", "annotate-note-label-wrap", "Note for selected / text mark");
    const noteInput = el("textarea", "annotate-note-input");
    noteInput.rows = 3; noteInput.maxLength = MAX_NOTE;
    noteInput.placeholder = "Example: Move this button above the title and make it red.";
    noteLabel.append(noteInput);
    const applyNote = button("Apply note", "annotate-primary", () => {
      const marks = state.history.marks.map((mark) => mark.id === state.selectedId ? { ...mark, note: redactNote(noteInput.value) } : mark);
      if (state.selectedId) state.history.commit(marks);
      draw();
    });
    const notes = el("div", "annotate-notes");
    const status = el("p", "annotate-status"); status.setAttribute("aria-live", "polite");
    const actions = el("div", "annotate-actions");
    actions.append(button("Export PNG", "annotate-secondary", () => exportPng(true)),
      button("Attach to chat", "annotate-primary", attachToChat));
    side.append(noteLabel, applyNote, el("h3", "", "Marks"), notes,
      el("p", "annotate-privacy", "Privacy: screenshots can contain private information. Nothing is sent until you attach and send the chat message. Page query strings and secret-like notes are redacted."),
      status, actions);
    const body = el("div", "annotate-body"); body.append(stage, side);
    overlay.append(header, toolbar, body);
    document.body.append(overlay);
    state = { image, meta, objectUrl, lastFocus, canvas, noteInput, status,
      history: createHistory(), tool: "arrow", color: "red", draft: null,
      selectedId: "", attached: false, frame: 0, keyboardCursor: null, keyboardStart: null, resizeObserver: null };
    const aspect = image.naturalWidth / image.naturalHeight;
    canvas.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
    stage.style.setProperty("--annotate-aspect", String(aspect));
    canvas.addEventListener("pointerdown", (event) => {
      event.preventDefault(); canvas.setPointerCapture(event.pointerId); canvas.focus();
      state.keyboardCursor = null; beginMark(pointFromEvent(event));
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!state.draft) return;
      const events = event.getCoalescedEvents ? event.getCoalescedEvents() : [event];
      for (const item of events) moveMark(pointFromEvent(item));
    });
    canvas.addEventListener("pointerup", (event) => { moveMark(pointFromEvent(event)); commitDraft(); });
    canvas.addEventListener("pointercancel", () => { state.draft = null; draw(); });
    canvas.addEventListener("keydown", (event) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "z") { event.preventDefault(); event.shiftKey ? state.history.redo() : state.history.undo(); draw(); return; }
      if ((event.ctrlKey || event.metaKey) && key === "y") { event.preventDefault(); state.history.redo(); draw(); return; }
      const toolKeys = { a: "arrow", b: "box", c: "circle", p: "pen", m: "marker", t: "text" };
      if (toolKeys[key]) { state.tool = toolKeys[key]; syncControls(); return; }
      if (event.key.startsWith("Arrow")) {
        event.preventDefault();
        state.keyboardCursor ||= { x: 500, y: 500 };
        const step = event.shiftKey ? 50 : 10;
        if (event.key === "ArrowLeft") state.keyboardCursor.x -= step;
        if (event.key === "ArrowRight") state.keyboardCursor.x += step;
        if (event.key === "ArrowUp") state.keyboardCursor.y -= step;
        if (event.key === "ArrowDown") state.keyboardCursor.y += step;
        state.keyboardCursor = normalizePoint(state.keyboardCursor);
        if (state.draft) moveMark(state.keyboardCursor);
        draw(); return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        state.keyboardCursor ||= { x: 500, y: 500 };
        if (state.draft) commitDraft(); else beginMark(state.keyboardCursor);
      }
      if (event.key === "Escape") { event.preventDefault(); closeEditor(); }
    });
    state.resizeObserver = new ResizeObserver(draw);
    state.resizeObserver.observe(stage);
    requestAnimationFrame(() => { overlay.classList.add("open"); draw(); canvas.focus(); });
    return true;
  }
  async function openSource(source = {}) {
    const src = source.src || source.dataUrl || "";
    if (!src) return false;
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = src; });
    if (image.naturalWidth > 20000 || image.naturalHeight > 20000 || image.naturalWidth * image.naturalHeight > 60000000) {
      throw new Error("Image dimensions exceed the annotation safety limit.");
    }
    return openEditor(image, source, source.objectUrl || "");
  }
  async function openFile(file, meta = {}) {
    if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 10485760) {
      throw new Error("Choose a PNG, JPEG, WebP, or GIF image up to 10 MB.");
    }
    const objectUrl = URL.createObjectURL(file);
    try { return await openSource({ ...meta, src: objectUrl, objectUrl, title: meta.title || file.name }); }
    catch (error) { URL.revokeObjectURL(objectUrl); throw error; }
  }
  function pickImage(meta = {}) {
    const input = el("input"); input.type = "file"; input.accept = "image/png,image/jpeg,image/webp,image/gif"; input.hidden = true;
    input.addEventListener("change", () => { if (input.files[0]) openFile(input.files[0], meta).catch((error) => window.alert(error.message)); input.remove(); });
    document.body.append(input); input.click();
  }
  async function openBrowser(tab = {}) {
    const api = window.agentForgeDesktop?.browser;
    if (api?.capture) {
      const capture = await api.capture(tab.id);
      return openSource({ src: capture.dataUrl, source: "browser", title: capture.title || tab.title,
        pageUrl: capture.url || tab.url, viewport: capture.viewport });
    }
    /* Cross-origin iframes cannot be captured safely in web/Android.
       Ask for a screenshot instead of pretending to read the page. */
    pickImage({ source: "browser", title: tab.title || "Browser screenshot", pageUrl: tab.url || "" });
    return true;
  }
  window.AgentForgeAnnotate = Object.freeze({ open: openSource, openFile, pickImage, openBrowser, close: () => closeEditor(true) });
})();
