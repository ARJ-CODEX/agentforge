"use strict";
/* AgentForge bounded fetch runtime. Extracted from app.js so the fetch
   contract (timeout, external abort, declared/streamed size caps, blob
   mode, redirect re-validation, cross-origin credential stripping) is
   runtime-testable without a DOM. */
(() => {
  function createFetchAndRead(deps = {}) {
    const fetchImpl = deps.fetchImpl || ((...args) => fetch(...args));
    const validateRedirect = typeof deps.validateRedirect === "function"
      ? deps.validateRedirect : (url) => url;
    return async function fetchAndRead(url, options = {}, timeoutMs = 30000,
        externalSignal = null, maxBytes = 5 * 1024 * 1024, asBlob = false, onResponse = null) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("Request timed out.")), timeoutMs);
      const onAbort = () => controller.abort(externalSignal.reason);
      if (externalSignal) {
        if (externalSignal.aborted) controller.abort(externalSignal.reason);
        else externalSignal.addEventListener("abort", onAbort, { once: true });
      }
      try {
        let currentUrl = String(url);
        let currentOptions = { ...options };
        let response = null;
        for (let hop = 0; hop <= 5; hop++) {
          response = await fetchImpl(currentUrl, {
            ...currentOptions, redirect: "manual", signal: controller.signal
          });
          const status = response.status;
          const location = response.headers && typeof response.headers.get === "function"
            ? response.headers.get("location") : null;
          if (![301, 302, 303, 307, 308].includes(status) || !location) break;
          if (hop === 5) throw new Error("Too many redirects.");
          let nextUrl;
          try { nextUrl = new URL(location, currentUrl).toString(); }
          catch { throw new Error("Redirect location is invalid."); }
          const safe = validateRedirect(nextUrl, currentUrl);
          if (!safe) throw new Error("Redirect to a blocked or private address was refused.");
          if (new URL(currentUrl).protocol === "https:" && new URL(safe).protocol !== "https:") {
            throw new Error("Redirect downgrading HTTPS was refused.");
          }
          const crossOrigin = new URL(safe).origin !== new URL(currentUrl).origin;
          const headers = { ...(currentOptions.headers || {}) };
          if (crossOrigin) {
            // Only a small safe list survives a cross-origin redirect;
            // custom credential headers must not leak to the new origin.
            for (const key of Object.keys(headers)) {
              if (!/^(accept|accept-language|content-type)$/i.test(key)) delete headers[key];
            }
            if (currentOptions.credentials) currentOptions = { ...currentOptions, credentials: "omit" };
          }
          currentOptions = { ...currentOptions, headers };
          if ([301, 302, 303].includes(status) &&
              !["GET", "HEAD"].includes(String(currentOptions.method || "GET").toUpperCase())) {
            currentOptions.method = "GET";
            delete currentOptions.body;
          }
          currentUrl = safe;
          if (response.body && typeof response.body.cancel === "function") {
            try { await response.body.cancel(); } catch { /* Redirect body discarded. */ }
          }
        }
        if (onResponse) onResponse(response);
        const declared = Number(response.headers.get("content-length")) || 0;
        if (declared > maxBytes) {
          controller.abort(new Error("Response is too large."));
          throw new Error("Response is too large.");
        }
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
        if (asBlob) {
          return { response, blob: new Blob([bytes], { type: response.headers.get("content-type") || "" }), text: "" };
        }
        return { response, text: new TextDecoder().decode(bytes), blob: null };
      } finally {
        clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
      }
    };
  }
  const api = { createFetchAndRead };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  window.AgentForgeFetch = api;
})();
