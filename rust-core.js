/* AgentForge Rust core loader by A.R.J.
 *
 * Phase 1 (shadow): the Rust/WASM core mirrors pure permission,
 * redaction, digest, and command-risk functions from core.js.
 * JavaScript remains authoritative. Every entry point returns null
 * when the WASM module is unavailable or an input cannot cross the
 * boundary safely, and callers must fall back to the JS result.
 * Inputs that cannot cross safely include rule fields containing the
 * \x1f/\x1e separators, lone UTF-16 surrogates (TextEncoder would
 * replace them), and astral-plane text that a JS slice() limit would
 * cut (the cut can split a surrogate pair, which UTF-8 cannot carry).
 * `shadowCompare` only reports mismatches; it never changes a
 * decision. See docs/RUST_CORE.md and https://github.com/ARJ-CODEX
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgentForgeRustCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const FIELD = "\u001f";
  const RECORD = "\u001e";
  let exportsRef = null;
  let loadPromise = null;

  function hasLoneSurrogate(text) {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = text.charCodeAt(i + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
        i++;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return true;
      }
    }
    return false;
  }
  function hasAstral(text) {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) return true;
    }
    return false;
  }
  function encodeField(value) {
    const text = value === null || value === undefined ? "" : String(value);
    if (text.includes(FIELD) || text.includes(RECORD) || hasLoneSurrogate(text)) return null;
    return text;
  }
  function encodeRawRules(rules) {
    const records = [];
    for (const rule of Array.isArray(rules) ? rules : []) {
      const isObject = Boolean(rule && typeof rule === "object" && !Array.isArray(rule));
      const raw = isObject ? rule : {};
      const resourceRaw = raw.resource ?? raw.pattern ?? raw.path;
      // JS normalize slices the trimmed resource to 512 UTF-16 units;
      // astral text past that cut cannot cross back faithfully.
      if (resourceRaw !== undefined && resourceRaw !== null) {
        const trimmed = String(resourceRaw).trim();
        if (trimmed.length > 512 && hasAstral(trimmed)) return null;
      }
      const fields = [
        encodeField(raw.action ?? raw.permission ?? ""),
        resourceRaw === undefined || resourceRaw === null ? "0" : "1",
        encodeField(resourceRaw ?? ""),
        encodeField(raw.effect ?? raw.decision ?? ""),
        raw.exact === true ? "1" : "0",
        isObject ? "1" : "0"
      ];
      if (fields.some((field) => field === null)) return null;
      records.push(fields.join(FIELD));
    }
    return records.join(RECORD);
  }
  function decodeRules(encoded) {
    if (!encoded) return [];
    return encoded.split(RECORD).map((record) => {
      const [action, resource, effect, exact] = record.split(FIELD);
      const rule = { action, resource, effect };
      if (exact === "1") rule.exact = true;
      return rule;
    });
  }
  function writeString(text) {
    const bytes = new TextEncoder().encode(text);
    const ptr = exportsRef.af_alloc(Math.max(1, bytes.length));
    new Uint8Array(exportsRef.memory.buffer, ptr, bytes.length).set(bytes);
    return { ptr, len: bytes.length };
  }
  function freeString(input) {
    if (!input) return;
    try {
      exportsRef.af_dealloc(input.ptr, Math.max(1, input.len));
    } catch { /* WASM already trapped; JS result stands. */ }
  }
  function readPacked(packed) {
    const ptr = Number(packed >> 32n);
    const len = Number(packed & 0xffffffffn);
    const bytes = new Uint8Array(exportsRef.memory.buffer, ptr, len).slice();
    freeString({ ptr, len });
    // ignoreBOM: a leading U+FEFF in the Rust output is data, not a
    // byte-order mark to strip.
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  }
  function callString(fn, text) {
    if (!exportsRef || hasLoneSurrogate(text)) return null;
    let input = null;
    try {
      input = writeString(text);
      return readPacked(exportsRef[fn](input.ptr, input.len));
    } catch {
      return null;
    } finally {
      freeString(input);
    }
  }

  async function load(source) {
    if (exportsRef) return true;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        let bytes = source;
        if (typeof source === "string") {
          const response = await fetch(source);
          if (!response.ok) return false;
          bytes = await response.arrayBuffer();
        }
        if (!bytes) return false;
        const { instance } = await WebAssembly.instantiate(bytes, {});
        const required = ["af_alloc", "af_dealloc", "af_glob_match",
          "af_is_secret_resource", "af_redact", "af_digest",
          "af_command_risk", "af_normalize_rules", "af_evaluate"];
        if (!instance.exports.memory || !instance.exports.memory.buffer ||
            required.some((name) => typeof instance.exports[name] !== "function")) {
          return false;
        }
        exportsRef = instance.exports;
        return true;
      } catch {
        return false;
      } finally {
        loadPromise = null;
      }
    })();
    return loadPromise;
  }

  function globMatch(pattern, value) {
    if (!exportsRef) return null;
    const patternText = String(pattern ?? "");
    const valueText = String(value ?? "");
    if (hasLoneSurrogate(patternText) || hasLoneSurrogate(valueText)) return null;
    let p = null;
    let v = null;
    try {
      p = writeString(patternText);
      v = writeString(valueText);
      return exportsRef.af_glob_match(p.ptr, p.len, v.ptr, v.len) === 1;
    } catch {
      return null;
    } finally {
      freeString(p);
      freeString(v);
    }
  }
  function isSecretResource(resource) {
    if (!exportsRef) return null;
    const text = String(resource ?? "");
    if (hasLoneSurrogate(text)) return null;
    let input = null;
    try {
      input = writeString(text);
      return exportsRef.af_is_secret_resource(input.ptr, input.len) === 1;
    } catch {
      return null;
    } finally {
      freeString(input);
    }
  }
  function normalizeRules(rules, cap = 500) {
    const encoded = encodeRawRules(rules);
    if (encoded === null) return null;
    // The exact cap formula from JS normalizePermissionRules, so
    // Infinity, NaN, and negative caps mean the same on both sides.
    const limit = Math.max(0, Math.min(2000, Math.floor(Number(cap)) || 0)) || 500;
    const out = callString("af_normalize_rules", `${limit}${RECORD}${encoded}`);
    return out === null ? null : decodeRules(out);
  }
  function evaluate(rules, action, resource, fallback = "ask") {
    const actionText = String(action ?? "");
    const resourceText = String(resource ?? "*");
    // JS evaluate slices action to 64 and resource to 1024 UTF-16
    // units; astral text past those cuts falls back to JS.
    if ((actionText.length > 64 && hasAstral(actionText)) ||
        (resourceText.length > 1024 && hasAstral(resourceText))) return null;
    const encoded = encodeRawRules(rules);
    const head = [encodeField(action), encodeField(resource), encodeField(fallback)];
    if (encoded === null || head.some((field) => field === null)) return null;
    const out = callString("af_evaluate", `${head.join(FIELD)}${RECORD}${encoded}`);
    if (out === null) return null;
    const [effect, secret, index] = out.split(FIELD);
    return { effect, secret: secret === "1", ruleIndex: Number(index) };
  }
  function redact(text) {
    return callString("af_redact", String(text ?? ""));
  }
  /* Digest of stably stringified argument text, redacted before
   * hashing exactly like JS argsDigest. The caller supplies the
   * stable stringification; the secret values inside it do not
   * change the result. */
  function digest(text) {
    return callString("af_digest", String(text ?? ""));
  }
  function commandRisk(command) {
    const out = callString("af_command_risk", String(command ?? ""));
    if (out === null) return null;
    const [level, ...reasons] = out.split("\n");
    return { level, reasons: reasons.filter(Boolean) };
  }
  function ready() {
    return Boolean(exportsRef);
  }

  /* Differential shadow check against the authoritative JS core.
   * Returns a list of mismatch descriptions (empty = parity on the
   * sampled inputs). Samples whose Rust side returns null (input
   * cannot cross the boundary; JS decides) are skipped, not counted
   * as parity. Never throws and never alters a decision.
   * Sample shapes:
   *   globs: [[pattern, value], ...]
   *   secrets: [resource, ...]
   *   redactions: [text, ...]
   *   commands: [command, ...]
   *   evaluations: [{rules, action, resource, fallback}, ...]
   *   normalizations: [{rules, cap}, ...]
   *   digests: [{args, text}, ...]  (text = stable stringify of args) */
  function shadowCompare(core, samples = {}) {
    const mismatches = [];
    if (!ready() || !core || !samples || typeof samples !== "object") return mismatches;
    const check = (label, jsValue, rustValue) => {
      if (rustValue === null || rustValue === undefined) return;
      if (JSON.stringify(jsValue) !== JSON.stringify(rustValue)) {
        mismatches.push({ label, js: jsValue, rust: rustValue });
      }
    };
    const each = (list, fn) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        try {
          fn(item);
        } catch { /* A malformed sample never breaks the caller. */ }
      }
    };
    each(samples.globs, (pair) => {
      if (!Array.isArray(pair)) return;
      check(`glob ${pair[0]} ~ ${pair[1]}`,
        core.globMatch(pair[0], pair[1]), globMatch(pair[0], pair[1]));
    });
    each(samples.secrets, (resource) => {
      const js = core.evaluatePermission([], "read", resource, "ask");
      const rust = evaluate([], "read", resource, "ask");
      check(`secret ${resource}`, js.secret, rust ? rust.secret : null);
      if (String(resource ?? "").length <= 1024) {
        check(`secret direct ${resource}`, js.secret, isSecretResource(resource));
      }
    });
    each(samples.redactions, (text) => {
      check("redact", core.redactCodeSecrets(text), redact(text));
    });
    each(samples.commands, (command) => {
      check(`risk ${command}`, core.commandRisk(command), commandRisk(command));
    });
    each(samples.evaluations, (sample) => {
      if (!sample || typeof sample !== "object") return;
      const js = core.evaluatePermission(sample.rules, sample.action, sample.resource, sample.fallback);
      const rust = evaluate(sample.rules, sample.action, sample.resource, sample.fallback);
      if (!rust) return;
      check(`evaluate ${sample.action} ${sample.resource}`,
        { effect: js.effect, secret: js.secret }, { effect: rust.effect, secret: rust.secret });
      const normalized = normalizeRules(sample.rules, 2000);
      if (normalized) {
        const rustRule = rust.ruleIndex >= 0 ? normalized[rust.ruleIndex] ?? null : null;
        check(`evaluate rule ${sample.action} ${sample.resource}`, js.rule ?? null, rustRule);
      }
    });
    each(samples.normalizations, (sample) => {
      if (!sample || typeof sample !== "object") return;
      check("normalize",
        core.normalizePermissionRules(sample.rules, sample.cap),
        normalizeRules(sample.rules, sample.cap));
    });
    each(samples.digests, (sample) => {
      if (!sample || typeof sample !== "object") return;
      check("digest", core.argsDigest(sample.args), digest(sample.text));
    });
    return mismatches;
  }

  return {
    load, ready, globMatch, isSecretResource, normalizeRules, evaluate,
    redact, digest, commandRisk, shadowCompare
  };
});
