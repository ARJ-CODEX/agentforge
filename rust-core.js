/* AgentForge Rust core loader by A.R.J.
 *
 * Phase 1 (shadow): the Rust/WASM core mirrors pure permission,
 * redaction, digest, and command-risk functions from core.js.
 * JavaScript remains authoritative. Every entry point returns null
 * when the WASM module is unavailable or an input cannot cross the
 * boundary safely, and callers must fall back to the JS result.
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

  function encodeField(value) {
    const text = value === null || value === undefined ? "" : String(value);
    if (text.includes(FIELD) || text.includes(RECORD)) return null;
    return text;
  }
  function encodeRawRules(rules) {
    const records = [];
    for (const rule of Array.isArray(rules) ? rules : []) {
      const isObject = Boolean(rule && typeof rule === "object" && !Array.isArray(rule));
      const raw = isObject ? rule : {};
      const resourceRaw = raw.resource ?? raw.pattern ?? raw.path;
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
  function readPacked(packed) {
    const ptr = Number(packed >> 32n);
    const len = Number(packed & 0xffffffffn);
    const bytes = new Uint8Array(exportsRef.memory.buffer, ptr, len).slice();
    exportsRef.af_dealloc(ptr, Math.max(1, len));
    return new TextDecoder().decode(bytes);
  }
  function callString(fn, text) {
    if (!exportsRef) return null;
    const input = writeString(String(text ?? ""));
    try {
      return readPacked(exportsRef[fn](input.ptr, input.len));
    } catch {
      return null;
    } finally {
      exportsRef.af_dealloc(input.ptr, Math.max(1, input.len));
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
        if (!instance.exports.af_glob_match || !instance.exports.memory) return false;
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
    const p = writeString(String(pattern ?? ""));
    const v = writeString(String(value ?? ""));
    try {
      return exportsRef.af_glob_match(p.ptr, p.len, v.ptr, v.len) === 1;
    } catch {
      return null;
    } finally {
      exportsRef.af_dealloc(p.ptr, Math.max(1, p.len));
      exportsRef.af_dealloc(v.ptr, Math.max(1, v.len));
    }
  }
  function isSecretResource(resource) {
    if (!exportsRef) return null;
    const input = writeString(String(resource ?? ""));
    try {
      return exportsRef.af_is_secret_resource(input.ptr, input.len) === 1;
    } catch {
      return null;
    } finally {
      exportsRef.af_dealloc(input.ptr, Math.max(1, input.len));
    }
  }
  function normalizeRules(rules, cap = 500) {
    const encoded = encodeRawRules(rules);
    if (encoded === null) return null;
    const out = callString("af_normalize_rules", `${Math.floor(Number(cap)) || 500}${RECORD}${encoded}`);
    return out === null ? null : decodeRules(out);
  }
  function evaluate(rules, action, resource, fallback = "ask") {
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
   * sampled inputs). Never throws and never alters a decision. */
  function shadowCompare(core, samples = {}) {
    const mismatches = [];
    if (!ready() || !core) return mismatches;
    const check = (label, jsValue, rustValue) => {
      if (rustValue === null || rustValue === undefined) return;
      if (JSON.stringify(jsValue) !== JSON.stringify(rustValue)) {
        mismatches.push({ label, js: jsValue, rust: rustValue });
      }
    };
    for (const [pattern, value] of samples.globs || []) {
      check(`glob ${pattern} ~ ${value}`, core.globMatch(pattern, value), globMatch(pattern, value));
    }
    for (const text of samples.redactions || []) {
      check("redact", core.redactCodeSecrets(text), redact(text));
    }
    for (const command of samples.commands || []) {
      check(`risk ${command}`, core.commandRisk(command), commandRisk(command));
    }
    for (const sample of samples.evaluations || []) {
      const js = core.evaluatePermission(sample.rules, sample.action, sample.resource, sample.fallback);
      const rust = evaluate(sample.rules, sample.action, sample.resource, sample.fallback);
      if (rust) check(`evaluate ${sample.action} ${sample.resource}`,
        { effect: js.effect, secret: js.secret }, { effect: rust.effect, secret: rust.secret });
    }
    return mismatches;
  }

  return {
    load, ready, globMatch, isSecretResource, normalizeRules, evaluate,
    redact, digest, commandRisk, shadowCompare
  };
});
