"use strict";
/* AgentForge Connections: GitHub + Cloudflare.
   Credentials live only in a separate local/session store. They are never
   added to AgentForge workspace state, backups, chat exports, or audit logs. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AgentForgeConnections = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const STORAGE_KEY = "agentforge.connections.v1";
  const SESSION_KEY = "agentforge.connections.session.v1";
  const AUDIT_KEY = "agentforge.connections.audit.v1";
  const MAX_RESPONSE_BYTES = 1024 * 1024;
  const DEFAULT_GITHUB_ACCOUNT = "ARJ-CODEX";
  const SERVICES = {
    github: {
      id: "github", label: "GitHub", apiBase: "https://api.github.com",
      tokenUrl: "https://github.com/settings/personal-access-tokens/new",
      oauthUrl: "https://github.com/settings/developers",
      revokeUrl: "https://github.com/settings/tokens",
      setup: "Use a fine-grained token limited to selected repositories, or a GitHub App/OAuth client ID with device flow enabled. AgentForge never uses a credential from another app."
    },
    cloudflare: {
      id: "cloudflare", label: "Cloudflare", apiBase: "https://api.cloudflare.com/client/v4",
      tokenUrl: "https://dash.cloudflare.com/profile/api-tokens",
      oauthUrl: "https://dash.cloudflare.com/",
      revokeUrl: "https://dash.cloudflare.com/profile/api-tokens",
      setup: "Use a scoped API token (never the Global API Key), or your own OAuth client with authorization code + PKCE. Limit the token to the accounts and zones AgentForge needs."
    }
  };
  const ACCESS_LEVELS = ["read", "write", "deploy", "destructive"];
  const clean = (value, max = 500) => String(value ?? "").trim().slice(0, max);
  const idPart = (value, label) => {
    const text = clean(value, 200);
    if (!/^[A-Za-z0-9_.-]+$/.test(text) || text === "." || text === "..") throw new Error(`Invalid ${label}.`);
    return encodeURIComponent(text);
  };
  const pathPart = (value, label) => {
    const text = clean(value, 500);
    if (!text || text.includes("..") || /[\u0000-\u001f\\]/.test(text)) throw new Error(`Invalid ${label}.`);
    return text.split("/").map((part) => encodeURIComponent(part)).join("/");
  };
  const num = (value, fallback, min, max) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : fallback;
  };
  const query = (params) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params || {})) {
      if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
    }
    const text = search.toString();
    return text ? `?${text}` : "";
  };
  const redact = (value, secret = "") => {
    let text = String(value ?? "");
    if (secret) text = text.split(secret).join("[redacted]");
    return text
      .replace(/\b(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[redacted]")
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, "Bearer [redacted]")
      .slice(0, 2000);
  };
  function defaultPolicy() { return { read: true, write: false, deploy: false, destructive: false }; }
  function normalizePolicy(raw) {
    const policy = defaultPolicy();
    if (raw && typeof raw === "object") for (const level of ACCESS_LEVELS) policy[level] = raw[level] === true;
    policy.read = true;
    if (policy.destructive) policy.write = true;
    if (policy.deploy) policy.write = true;
    return policy;
  }
  function normalizeConnection(service, raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      service,
      status: ["disconnected", "setup-required", "connected", "error"].includes(source.status) ? source.status : "disconnected",
      method: ["token", "oauth"].includes(source.method) ? source.method : "",
      token: clean(source.token, 4096),
      refreshToken: clean(source.refreshToken, 4096),
      clientId: clean(source.clientId, 300),
      accountId: clean(source.accountId, 200),
      accountName: clean(source.accountName, 200),
      expectedAccount: service === "github" ? clean(source.expectedAccount, 100) || DEFAULT_GITHUB_ACCOUNT : clean(source.expectedAccount, 200),
      scopes: Array.isArray(source.scopes) ? source.scopes.map((x) => clean(x, 100)).filter(Boolean).slice(0, 50) : [],
      policy: normalizePolicy(source.policy),
      persistence: source.persistence === "persistent" ? "persistent" : "session",
      connectedAt: num(source.connectedAt, 0, 0, 4102444800000),
      lastCheckedAt: num(source.lastCheckedAt, 0, 0, 4102444800000),
      rateLimit: source.rateLimit && typeof source.rateLimit === "object" ? {
        limit: num(source.rateLimit.limit, 0, 0, 1e9), remaining: num(source.rateLimit.remaining, 0, 0, 1e9),
        resetAt: num(source.rateLimit.resetAt, 0, 0, 4102444800000), retryAfterSeconds: num(source.rateLimit.retryAfterSeconds, 0, 0, 86400)
      } : null,
      error: clean(source.error, 500)
    };
  }
  function emptyStore() {
    return { version: 1, github: normalizeConnection("github", {}), cloudflare: normalizeConnection("cloudflare", {}) };
  }
  function parseStore(text) {
    try {
      const raw = JSON.parse(text || "{}");
      return { version: 1, github: normalizeConnection("github", raw.github), cloudflare: normalizeConnection("cloudflare", raw.cloudflare) };
    } catch { return emptyStore(); }
  }
  function memoryStorage() {
    const map = new Map();
    return { getItem: (k) => map.has(k) ? map.get(k) : null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  }
  class ConnectionStore {
    constructor(options = {}) {
      this.persistent = options.persistent || (typeof localStorage !== "undefined" ? localStorage : memoryStorage());
      this.session = options.session || (typeof sessionStorage !== "undefined" ? sessionStorage : memoryStorage());
      this.data = emptyStore();
      this.load();
    }
    load() {
      const persistent = parseStore(this.safeGet(this.persistent, STORAGE_KEY));
      const session = parseStore(this.safeGet(this.session, SESSION_KEY));
      for (const service of Object.keys(SERVICES)) {
        this.data[service] = session[service].token ? session[service] : persistent[service];
      }
      return this.data;
    }
    safeGet(storage, key) { try { return storage.getItem(key); } catch { return null; } }
    safeSet(storage, key, value) { try { storage.setItem(key, value); return true; } catch { return false; } }
    safeRemove(storage, key) { try { storage.removeItem(key); } catch { /* already unavailable */ } }
    get(service) { return this.data[service]; }
    save(service) {
      const connection = normalizeConnection(service, this.data[service]);
      this.data[service] = connection;
      const target = connection.persistence === "persistent" ? this.persistent : this.session;
      const other = connection.persistence === "persistent" ? this.session : this.persistent;
      const key = connection.persistence === "persistent" ? STORAGE_KEY : SESSION_KEY;
      const otherKey = connection.persistence === "persistent" ? SESSION_KEY : STORAGE_KEY;
      const existing = parseStore(this.safeGet(target, key));
      existing[service] = connection;
      if (!this.safeSet(target, key, JSON.stringify(existing))) throw new Error("Connection storage is unavailable or full.");
      const otherData = parseStore(this.safeGet(other, otherKey));
      if (otherData[service].token || otherData[service].status !== "disconnected") {
        otherData[service] = normalizeConnection(service, { expectedAccount: connection.expectedAccount });
        this.safeSet(other, otherKey, JSON.stringify(otherData));
      }
      return connection;
    }
    set(service, patch) { Object.assign(this.data[service], patch || {}); return this.save(service); }
    disconnect(service) {
      const expectedAccount = this.data[service].expectedAccount;
      this.data[service] = normalizeConnection(service, { expectedAccount, status: "disconnected" });
      for (const [storage, key] of [[this.persistent, STORAGE_KEY], [this.session, SESSION_KEY]]) {
        const data = parseStore(this.safeGet(storage, key));
        data[service] = this.data[service];
        this.safeSet(storage, key, JSON.stringify(data));
      }
      return this.data[service];
    }
    audit(entry) {
      let rows = [];
      try { rows = JSON.parse(this.safeGet(this.persistent, AUDIT_KEY) || "[]"); } catch { rows = []; }
      if (!Array.isArray(rows)) rows = [];
      rows.unshift({
        at: Date.now(), service: clean(entry.service, 40), action: clean(entry.action, 120),
        access: clean(entry.access, 40), resource: redact(entry.resource, entry.secret || "").slice(0, 300),
        result: clean(entry.result, 80), detail: redact(entry.detail, entry.secret || "").slice(0, 500)
      });
      this.safeSet(this.persistent, AUDIT_KEY, JSON.stringify(rows.slice(0, 200)));
      return rows[0];
    }
    auditLog() {
      try { const rows = JSON.parse(this.safeGet(this.persistent, AUDIT_KEY) || "[]"); return Array.isArray(rows) ? rows.slice(0, 200) : []; }
      catch { return []; }
    }
    clearAudit() { this.safeRemove(this.persistent, AUDIT_KEY); }
  }
  class ConnectionError extends Error {
    constructor(message, details = {}) {
      super(message); this.name = "ConnectionError";
      this.status = details.status || 0; this.kind = details.kind || "connection";
      this.retryAfterSeconds = details.retryAfterSeconds || 0; this.rateLimit = details.rateLimit || null;
    }
  }
  function parseRateLimit(headers) {
    const get = (name) => headers && typeof headers.get === "function" ? headers.get(name) : headers && headers[name];
    const retry = Number(get("retry-after"));
    const reset = Number(get("x-ratelimit-reset"));
    const limit = Number(get("x-ratelimit-limit"));
    const remaining = Number(get("x-ratelimit-remaining"));
    if (![retry, reset, limit, remaining].some(Number.isFinite)) return null;
    return {
      limit: Number.isFinite(limit) ? limit : 0,
      remaining: Number.isFinite(remaining) ? remaining : 0,
      resetAt: Number.isFinite(reset) ? reset * 1000 : 0,
      retryAfterSeconds: Number.isFinite(retry) ? retry : 0
    };
  }
  async function readBounded(response) {
    if (!response.body || typeof response.body.getReader !== "function") {
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new ConnectionError("Response is too large.", { kind: "too-large" });
      return text;
    }
    const reader = response.body.getReader(); const decoder = new TextDecoder();
    let total = 0, text = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new ConnectionError("Response is too large.", { kind: "too-large" }); }
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } finally { try { reader.releaseLock(); } catch { /* closed */ } }
  }
  function summarize(value, depth = 0) {
    if (depth > 4) return "[nested]";
    if (Array.isArray(value)) return value.slice(0, 50).map((item) => summarize(item, depth + 1));
    if (!value || typeof value !== "object") return typeof value === "string" ? redact(value).slice(0, 4000) : value;
    const keep = {};
    for (const [key, item] of Object.entries(value).slice(0, 80)) {
      if (/token|secret|password|authorization|private_key/i.test(key)) continue;
      keep[key] = summarize(item, depth + 1);
    }
    return keep;
  }
  const tool = (name, service, access, description, properties, required) => ({
    name, service, access, description,
    definition: { type: "function", function: { name, description, parameters: { type: "object", properties, required: required || [], additionalProperties: false } } }
  });
  const S = { type: "string" }, N = { type: "number" }, B = { type: "boolean" }, O = { type: "object" };
  const TOOLS = [
    tool("github_account", "github", "read", "Read the connected GitHub account and rate limit.", {}),
    tool("github_list_repositories", "github", "read", "List repositories visible to the connected GitHub credential.", { owner: S, page: N, per_page: N }),
    tool("github_get_repository", "github", "read", "Read one GitHub repository.", { owner: S, repo: S }, ["owner", "repo"]),
    tool("github_list_issues", "github", "read", "List GitHub issues.", { owner: S, repo: S, state: S, page: N, per_page: N }, ["owner", "repo"]),
    tool("github_get_issue", "github", "read", "Read one GitHub issue.", { owner: S, repo: S, number: N }, ["owner", "repo", "number"]),
    tool("github_create_issue", "github", "write", "Create a GitHub issue. Requires approval.", { owner: S, repo: S, title: S, body: S, labels: { type: "array", items: S } }, ["owner", "repo", "title"]),
    tool("github_comment_issue", "github", "write", "Comment on a GitHub issue or pull request. Requires approval.", { owner: S, repo: S, number: N, body: S }, ["owner", "repo", "number", "body"]),
    tool("github_update_issue", "github", "write", "Update or close a GitHub issue. Requires approval.", { owner: S, repo: S, number: N, title: S, body: S, state: S }, ["owner", "repo", "number"]),
    tool("github_list_pull_requests", "github", "read", "List GitHub pull requests.", { owner: S, repo: S, state: S, page: N, per_page: N }, ["owner", "repo"]),
    tool("github_get_pull_request", "github", "read", "Read one GitHub pull request.", { owner: S, repo: S, number: N }, ["owner", "repo", "number"]),
    tool("github_create_pull_request", "github", "write", "Create a GitHub pull request. Requires approval.", { owner: S, repo: S, title: S, head: S, base: S, body: S, draft: B }, ["owner", "repo", "title", "head", "base"]),
    tool("github_review_pull_request", "github", "write", "Submit a GitHub pull request review. Requires approval.", { owner: S, repo: S, number: N, event: S, body: S }, ["owner", "repo", "number", "event"]),
    tool("github_list_actions_runs", "github", "read", "List GitHub Actions workflow runs.", { owner: S, repo: S, page: N, per_page: N }, ["owner", "repo"]),
    tool("github_list_workflows", "github", "read", "List GitHub Actions workflows.", { owner: S, repo: S }, ["owner", "repo"]),
    tool("github_dispatch_workflow", "github", "deploy", "Dispatch a GitHub Actions workflow. Requires approval.", { owner: S, repo: S, workflow_id: S, ref: S, inputs: O }, ["owner", "repo", "workflow_id", "ref"]),
    tool("github_rerun_actions_run", "github", "deploy", "Re-run a GitHub Actions run. Requires approval.", { owner: S, repo: S, run_id: N }, ["owner", "repo", "run_id"]),
    tool("github_cancel_actions_run", "github", "destructive", "Cancel a GitHub Actions run. Requires approval.", { owner: S, repo: S, run_id: N }, ["owner", "repo", "run_id"]),
    tool("github_list_releases", "github", "read", "List GitHub releases.", { owner: S, repo: S, page: N, per_page: N }, ["owner", "repo"]),
    tool("github_create_release", "github", "deploy", "Create a GitHub release. Requires approval.", { owner: S, repo: S, tag_name: S, name: S, body: S, draft: B, prerelease: B }, ["owner", "repo", "tag_name"]),
    tool("github_delete_release", "github", "destructive", "Delete a GitHub release. Requires approval.", { owner: S, repo: S, release_id: N }, ["owner", "repo", "release_id"]),
    tool("cloudflare_account", "cloudflare", "read", "Verify the Cloudflare token and list accessible accounts.", {}),
    tool("cloudflare_list_zones", "cloudflare", "read", "List Cloudflare zones.", { account_id: S, name: S, page: N, per_page: N }),
    tool("cloudflare_get_zone", "cloudflare", "read", "Read one Cloudflare zone.", { zone_id: S }, ["zone_id"]),
    tool("cloudflare_list_dns_records", "cloudflare", "read", "List Cloudflare DNS records.", { zone_id: S, type: S, name: S, page: N, per_page: N }, ["zone_id"]),
    tool("cloudflare_create_dns_record", "cloudflare", "write", "Create a Cloudflare DNS record. Requires approval.", { zone_id: S, type: S, name: S, content: S, ttl: N, proxied: B }, ["zone_id", "type", "name", "content"]),
    tool("cloudflare_update_dns_record", "cloudflare", "write", "Update a Cloudflare DNS record. Requires approval.", { zone_id: S, record_id: S, type: S, name: S, content: S, ttl: N, proxied: B }, ["zone_id", "record_id", "type", "name", "content"]),
    tool("cloudflare_delete_dns_record", "cloudflare", "destructive", "Delete a Cloudflare DNS record. Requires approval.", { zone_id: S, record_id: S }, ["zone_id", "record_id"]),
    tool("cloudflare_list_pages_projects", "cloudflare", "read", "List Cloudflare Pages projects.", { account_id: S, page: N, per_page: N }),
    tool("cloudflare_list_pages_deployments", "cloudflare", "read", "List Cloudflare Pages deployments.", { account_id: S, project_name: S, page: N, per_page: N }, ["project_name"]),
    tool("cloudflare_pages_deployment_logs", "cloudflare", "read", "Read Cloudflare Pages deployment logs.", { account_id: S, project_name: S, deployment_id: S }, ["project_name", "deployment_id"]),
    tool("cloudflare_retry_pages_deployment", "cloudflare", "deploy", "Retry a Cloudflare Pages deployment. Requires approval.", { account_id: S, project_name: S, deployment_id: S }, ["project_name", "deployment_id"]),
    tool("cloudflare_rollback_pages_deployment", "cloudflare", "deploy", "Roll back a Cloudflare Pages deployment. Requires approval.", { account_id: S, project_name: S, deployment_id: S }, ["project_name", "deployment_id"]),
    tool("cloudflare_delete_pages_deployment", "cloudflare", "destructive", "Delete a Cloudflare Pages deployment. Requires approval.", { account_id: S, project_name: S, deployment_id: S }, ["project_name", "deployment_id"]),
    tool("cloudflare_list_workers", "cloudflare", "read", "List Cloudflare Workers scripts.", { account_id: S }),
    tool("cloudflare_worker_deployments", "cloudflare", "read", "List Cloudflare Worker deployments.", { account_id: S, script_name: S }, ["script_name"]),
    tool("cloudflare_deploy_worker", "cloudflare", "deploy", "Deploy Worker JavaScript module code. Requires approval.", { account_id: S, script_name: S, code: S, compatibility_date: S }, ["script_name", "code"]),
    tool("cloudflare_delete_worker", "cloudflare", "destructive", "Delete a Cloudflare Worker. Requires approval.", { account_id: S, script_name: S }, ["script_name"]),
    tool("cloudflare_create_worker_tail", "cloudflare", "read", "Create a short-lived Cloudflare Workers tail session for logs.", { account_id: S, script_name: S }, ["script_name"]),
    tool("cloudflare_delete_worker_tail", "cloudflare", "write", "Delete a Cloudflare Workers tail session. Requires approval.", { account_id: S, script_name: S, tail_id: S }, ["script_name", "tail_id"])
  ];
  const TOOL_MAP = new Map(TOOLS.map((item) => [item.name, item]));
  function toolInfo(name) { return TOOL_MAP.get(name) || null; }
  function availableToolDefinitions(store) {
    return TOOLS.filter((item) => {
      const connection = store.get(item.service);
      return connection && connection.token && connection.status === "connected" && normalizePolicy(connection.policy)[item.access];
    }).map((item) => item.definition);
  }
  class ConnectionClient {
    constructor(store, options = {}) {
      this.store = store;
      this.fetch = options.fetch || ((...args) => fetch(...args));
      this.timeoutMs = options.timeoutMs || 30000;
    }
    async request(service, path, options = {}) {
      const connection = this.store.get(service);
      const anonymous = options.anonymous === true;
      if (!anonymous && (!connection || !connection.token)) throw new ConnectionError(`${SERVICES[service].label} is not connected in AgentForge.`, { kind: "setup-required" });
      const access = options.access || "read";
      if (!anonymous && !normalizePolicy(connection.policy)[access]) {
        throw new ConnectionError(`${SERVICES[service].label} ${access} access is disabled in AgentForge connection policy.`, { kind: "policy" });
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("Connection request timed out.")), this.timeoutMs);
      const onAbort = () => controller.abort(options.signal.reason || new Error("Cancelled."));
      if (options.signal) {
        if (options.signal.aborted) controller.abort(options.signal.reason || new Error("Cancelled."));
        else options.signal.addEventListener("abort", onAbort, { once: true });
      }
      const headers = { Accept: service === "github" ? "application/vnd.github+json" : "application/json", ...(options.headers || {}) };
      if (!anonymous) headers.Authorization = `Bearer ${connection.token}`;
      if (service === "github") headers["X-GitHub-Api-Version"] = "2022-11-28";
      let body = options.body;
      if (body !== undefined && typeof body !== "string" && !(typeof FormData !== "undefined" && body instanceof FormData)) {
        headers["Content-Type"] = "application/json"; body = JSON.stringify(body);
      }
      const resource = `${options.method || "GET"} ${path.split("?")[0]}`;
      try {
        const response = await this.fetch(`${SERVICES[service].apiBase}${path}`, {
          method: options.method || "GET", headers, body, signal: controller.signal, credentials: "omit", redirect: "error"
        });
        const text = await readBounded(response);
        let data = {};
        if (text) { try { data = JSON.parse(text); } catch { data = { message: redact(text, connection.token) }; } }
        const rateLimit = parseRateLimit(response.headers);
        if (rateLimit && !anonymous) this.store.set(service, { rateLimit, lastCheckedAt: Date.now() });
        const scopes = response.headers && response.headers.get ? response.headers.get("x-oauth-scopes") : "";
        if (service === "github" && scopes && !anonymous) this.store.set(service, { scopes: scopes.split(",").map((x) => x.trim()).filter(Boolean) });
        if (!response.ok || (service === "cloudflare" && data && data.success === false)) {
          const errors = service === "cloudflare" && Array.isArray(data.errors) ? data.errors.map((e) => e.message).filter(Boolean).join("; ") : "";
          const message = redact(errors || data.message || `HTTP ${response.status}`, connection.token);
          const kind = response.status === 401 ? "auth" : response.status === 403 && /rate limit/i.test(message) ? "rate-limit"
            : response.status === 429 ? "rate-limit" : response.status === 403 ? "permission" : response.status === 404 ? "not-found" : "api";
          throw new ConnectionError(message, { status: response.status, kind, rateLimit, retryAfterSeconds: rateLimit ? rateLimit.retryAfterSeconds : 0 });
        }
        this.store.audit({ service, action: options.action || resource, access, resource, result: "success", secret: connection.token });
        return service === "cloudflare" && data && Object.prototype.hasOwnProperty.call(data, "result") ? data.result : data;
      } catch (error) {
        const wrapped = error instanceof ConnectionError ? error : new ConnectionError(redact(error.message || "Connection failed.", connection.token), { kind: controller.signal.aborted ? "cancelled" : "network" });
        this.store.audit({ service, action: options.action || resource, access, resource, result: "error", detail: wrapped.message, secret: connection.token });
        throw wrapped;
      } finally {
        clearTimeout(timer);
        if (options.signal) options.signal.removeEventListener("abort", onAbort);
      }
    }
    async testGitHubPublic(owner = DEFAULT_GITHUB_ACCOUNT, repo = "agentforge", signal) {
      const safeOwner = idPart(owner, "GitHub account"), safeRepo = idPart(repo, "repository");
      const data = await this.request("github", `/repos/${safeOwner}/${safeRepo}`, { anonymous: true, signal, action: "github_public_repository_test" });
      return summarize({ owner: data.owner && data.owner.login, repository: data.full_name, private: data.private, defaultBranch: data.default_branch, htmlUrl: data.html_url, authenticated: false });
    }
    async verify(service, signal) {
      if (service === "github") {
        const user = await this.request(service, "/user", { signal, action: "github_verify" });
        const expected = clean(this.store.get(service).expectedAccount, 100);
        const login = clean(user.login, 100);
        if (expected && login.toLowerCase() !== expected.toLowerCase()) {
          this.store.set(service, { status: "error", error: `Connected account is ${login}, expected ${expected}.`, lastCheckedAt: Date.now() });
          throw new ConnectionError(`Connected GitHub account is ${login}, not expected ${expected}. Disconnect or change the expected account.`, { kind: "account-mismatch" });
        }
        this.store.set(service, { status: "connected", accountId: String(user.id || ""), accountName: login, error: "", lastCheckedAt: Date.now() });
        return summarize({ login, id: user.id, name: user.name, htmlUrl: user.html_url, type: user.type });
      }
      const verified = await this.request(service, "/user/tokens/verify", { signal, action: "cloudflare_verify_token" });
      const accounts = await this.request(service, "/accounts?per_page=50", { signal, action: "cloudflare_list_accounts" });
      const first = Array.isArray(accounts) ? accounts[0] : null;
      this.store.set(service, {
        status: "connected", accountId: this.store.get(service).accountId || clean(first && first.id, 200),
        accountName: clean(first && first.name, 200), error: "", lastCheckedAt: Date.now()
      });
      return summarize({ tokenStatus: verified && verified.status, accounts: Array.isArray(accounts) ? accounts.map((a) => ({ id: a.id, name: a.name })) : [] });
    }
    accountId(service, args) {
      const value = clean(args.account_id, 200) || this.store.get(service).accountId;
      if (!value) throw new Error("Cloudflare account ID is required. Verify the connection or enter an account ID.");
      return idPart(value, "Cloudflare account ID");
    }
    async execute(name, args = {}, signal) {
      const info = toolInfo(name);
      if (!info) throw new Error(`Unknown connection tool: ${name}`);
      const service = info.service, access = info.access;
      const page = num(args.page, 1, 1, 10000), perPage = num(args.per_page, 30, 1, 100);
      const ghRepo = () => `/repos/${idPart(args.owner, "owner")}/${idPart(args.repo, "repository")}`;
      const cfAccount = () => `/accounts/${this.accountId(service, args)}`;
      let result;
      switch (name) {
        case "github_account": result = await this.verify(service, signal); break;
        case "github_list_repositories":
          result = args.owner
            ? await this.request(service, `/users/${idPart(args.owner, "owner")}/repos${query({ page, per_page: perPage, sort: "updated" })}`, { access, signal, action: name })
            : await this.request(service, `/user/repos${query({ page, per_page: perPage, sort: "updated", affiliation: "owner,collaborator,organization_member" })}`, { access, signal, action: name });
          break;
        case "github_get_repository": result = await this.request(service, ghRepo(), { access, signal, action: name }); break;
        case "github_list_issues": result = await this.request(service, `${ghRepo()}/issues${query({ state: clean(args.state, 20) || "open", page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "github_get_issue": result = await this.request(service, `${ghRepo()}/issues/${num(args.number, 0, 1, 1e9)}`, { access, signal, action: name }); break;
        case "github_create_issue": result = await this.request(service, `${ghRepo()}/issues`, { access, signal, action: name, method: "POST", body: { title: clean(args.title, 500), body: clean(args.body, 60000), labels: Array.isArray(args.labels) ? args.labels.map((x) => clean(x, 100)).slice(0, 20) : undefined } }); break;
        case "github_comment_issue": result = await this.request(service, `${ghRepo()}/issues/${num(args.number, 0, 1, 1e9)}/comments`, { access, signal, action: name, method: "POST", body: { body: clean(args.body, 60000) } }); break;
        case "github_update_issue": result = await this.request(service, `${ghRepo()}/issues/${num(args.number, 0, 1, 1e9)}`, { access, signal, action: name, method: "PATCH", body: { title: args.title ? clean(args.title, 500) : undefined, body: args.body ? clean(args.body, 60000) : undefined, state: ["open", "closed"].includes(args.state) ? args.state : undefined } }); break;
        case "github_list_pull_requests": result = await this.request(service, `${ghRepo()}/pulls${query({ state: clean(args.state, 20) || "open", page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "github_get_pull_request": result = await this.request(service, `${ghRepo()}/pulls/${num(args.number, 0, 1, 1e9)}`, { access, signal, action: name }); break;
        case "github_create_pull_request": result = await this.request(service, `${ghRepo()}/pulls`, { access, signal, action: name, method: "POST", body: { title: clean(args.title, 500), head: clean(args.head, 300), base: clean(args.base, 300), body: clean(args.body, 60000), draft: args.draft === true } }); break;
        case "github_review_pull_request": {
          const event = clean(args.event, 30).toUpperCase();
          if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(event)) throw new Error("Review event must be APPROVE, REQUEST_CHANGES, or COMMENT.");
          result = await this.request(service, `${ghRepo()}/pulls/${num(args.number, 0, 1, 1e9)}/reviews`, { access, signal, action: name, method: "POST", body: { event, body: clean(args.body, 60000) } });
          break;
        }
        case "github_list_actions_runs": result = await this.request(service, `${ghRepo()}/actions/runs${query({ page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "github_list_workflows": result = await this.request(service, `${ghRepo()}/actions/workflows${query({ page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "github_dispatch_workflow": result = await this.request(service, `${ghRepo()}/actions/workflows/${idPart(args.workflow_id, "workflow")}/dispatches`, { access, signal, action: name, method: "POST", body: { ref: clean(args.ref, 300), inputs: args.inputs && typeof args.inputs === "object" && !Array.isArray(args.inputs) ? summarize(args.inputs) : undefined } }); break;
        case "github_rerun_actions_run": result = await this.request(service, `${ghRepo()}/actions/runs/${num(args.run_id, 0, 1, 1e12)}/rerun`, { access, signal, action: name, method: "POST", body: {} }); break;
        case "github_cancel_actions_run": result = await this.request(service, `${ghRepo()}/actions/runs/${num(args.run_id, 0, 1, 1e12)}/cancel`, { access, signal, action: name, method: "POST", body: {} }); break;
        case "github_list_releases": result = await this.request(service, `${ghRepo()}/releases${query({ page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "github_create_release": result = await this.request(service, `${ghRepo()}/releases`, { access, signal, action: name, method: "POST", body: { tag_name: clean(args.tag_name, 200), name: clean(args.name, 500) || clean(args.tag_name, 200), body: clean(args.body, 60000), draft: args.draft === true, prerelease: args.prerelease === true } }); break;
        case "github_delete_release": result = await this.request(service, `${ghRepo()}/releases/${num(args.release_id, 0, 1, 1e12)}`, { access, signal, action: name, method: "DELETE" }); break;
        case "cloudflare_account": result = await this.verify(service, signal); break;
        case "cloudflare_list_zones": result = await this.request(service, `/zones${query({ account_id: clean(args.account_id, 200) || this.store.get(service).accountId, name: clean(args.name, 300), page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "cloudflare_get_zone": result = await this.request(service, `/zones/${idPart(args.zone_id, "zone ID")}`, { access, signal, action: name }); break;
        case "cloudflare_list_dns_records": result = await this.request(service, `/zones/${idPart(args.zone_id, "zone ID")}/dns_records${query({ type: clean(args.type, 20), name: clean(args.name, 500), page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "cloudflare_create_dns_record":
        case "cloudflare_update_dns_record": {
          const zone = idPart(args.zone_id, "zone ID");
          const body = { type: clean(args.type, 20).toUpperCase(), name: clean(args.name, 500), content: clean(args.content, 4000), ttl: num(args.ttl, 1, 1, 86400), proxied: args.proxied === true };
          result = name.endsWith("create_dns_record")
            ? await this.request(service, `/zones/${zone}/dns_records`, { access, signal, action: name, method: "POST", body })
            : await this.request(service, `/zones/${zone}/dns_records/${idPart(args.record_id, "DNS record ID")}`, { access, signal, action: name, method: "PUT", body });
          break;
        }
        case "cloudflare_delete_dns_record": result = await this.request(service, `/zones/${idPart(args.zone_id, "zone ID")}/dns_records/${idPart(args.record_id, "DNS record ID")}`, { access, signal, action: name, method: "DELETE" }); break;
        case "cloudflare_list_pages_projects": result = await this.request(service, `${cfAccount()}/pages/projects${query({ page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "cloudflare_list_pages_deployments": result = await this.request(service, `${cfAccount()}/pages/projects/${idPart(args.project_name, "Pages project")}/deployments${query({ page, per_page: perPage })}`, { access, signal, action: name }); break;
        case "cloudflare_pages_deployment_logs": result = await this.request(service, `${cfAccount()}/pages/projects/${idPart(args.project_name, "Pages project")}/deployments/${idPart(args.deployment_id, "deployment ID")}/history/logs`, { access, signal, action: name }); break;
        case "cloudflare_retry_pages_deployment": result = await this.request(service, `${cfAccount()}/pages/projects/${idPart(args.project_name, "Pages project")}/deployments/${idPart(args.deployment_id, "deployment ID")}/retry`, { access, signal, action: name, method: "POST", body: {} }); break;
        case "cloudflare_rollback_pages_deployment": result = await this.request(service, `${cfAccount()}/pages/projects/${idPart(args.project_name, "Pages project")}/deployments/${idPart(args.deployment_id, "deployment ID")}/rollback`, { access, signal, action: name, method: "POST", body: {} }); break;
        case "cloudflare_delete_pages_deployment": result = await this.request(service, `${cfAccount()}/pages/projects/${idPart(args.project_name, "Pages project")}/deployments/${idPart(args.deployment_id, "deployment ID")}`, { access, signal, action: name, method: "DELETE" }); break;
        case "cloudflare_list_workers": result = await this.request(service, `${cfAccount()}/workers/scripts`, { access, signal, action: name }); break;
        case "cloudflare_worker_deployments": result = await this.request(service, `${cfAccount()}/workers/scripts/${idPart(args.script_name, "Worker name")}/deployments`, { access, signal, action: name }); break;
        case "cloudflare_deploy_worker": {
          const code = String(args.code || "");
          if (!code || code.length > 500000) throw new Error("Worker code must be between 1 and 500,000 characters.");
          const form = new FormData();
          form.append("metadata", new Blob([JSON.stringify({ main_module: "worker.js", compatibility_date: clean(args.compatibility_date, 20) || "2026-01-01" })], { type: "application/json" }));
          form.append("worker.js", new Blob([code], { type: "application/javascript+module" }), "worker.js");
          result = await this.request(service, `${cfAccount()}/workers/scripts/${idPart(args.script_name, "Worker name")}`, { access, signal, action: name, method: "PUT", body: form });
          break;
        }
        case "cloudflare_delete_worker": result = await this.request(service, `${cfAccount()}/workers/scripts/${idPart(args.script_name, "Worker name")}`, { access, signal, action: name, method: "DELETE" }); break;
        case "cloudflare_create_worker_tail": result = await this.request(service, `${cfAccount()}/workers/scripts/${idPart(args.script_name, "Worker name")}/tails`, { access, signal, action: name, method: "POST", body: {} }); break;
        case "cloudflare_delete_worker_tail": result = await this.request(service, `${cfAccount()}/workers/scripts/${idPart(args.script_name, "Worker name")}/tails/${idPart(args.tail_id, "tail ID")}`, { access, signal, action: name, method: "DELETE" }); break;
        default: throw new Error(`Connection tool is not implemented: ${name}`);
      }
      return summarize(result === undefined || result === "" ? { ok: true } : result);
    }
    async githubDeviceStart(clientId, scopes, signal) {
      const id = clean(clientId, 300);
      if (!id) throw new Error("Enter your GitHub App/OAuth client ID first. No client secret is needed for device flow.");
      const response = await this.fetch("https://github.com/login/device/code", {
        method: "POST", credentials: "omit", signal,
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: id, scope: (scopes || []).join(" ") })
      });
      const data = JSON.parse(await readBounded(response) || "{}");
      if (!response.ok || !data.device_code) throw new ConnectionError(redact(data.error_description || data.error || "GitHub device flow could not start."), { status: response.status, kind: "oauth" });
      return data;
    }
    async githubDevicePoll(clientId, deviceCode, signal) {
      const response = await this.fetch("https://github.com/login/oauth/access_token", {
        method: "POST", credentials: "omit", signal,
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clean(clientId, 300), device_code: clean(deviceCode, 1000), grant_type: "urn:ietf:params:oauth:grant-type:device_code" })
      });
      const data = JSON.parse(await readBounded(response) || "{}");
      if (data.access_token) return data;
      if (["authorization_pending", "slow_down"].includes(data.error)) return data;
      throw new ConnectionError(redact(data.error_description || data.error || "GitHub authorization failed."), { status: response.status, kind: "oauth" });
    }
    cloudflareOAuthUrl(clientId, redirectUri, scopes, state, challenge) {
      const url = new URL("https://dash.cloudflare.com/oauth2/auth");
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", clean(clientId, 300));
      url.searchParams.set("redirect_uri", clean(redirectUri, 1000));
      url.searchParams.set("scope", (scopes || []).join(" "));
      url.searchParams.set("state", clean(state, 200));
      if (challenge) { url.searchParams.set("code_challenge", challenge); url.searchParams.set("code_challenge_method", "S256"); }
      return url.toString();
    }
    async cloudflareOAuthExchange(clientId, redirectUri, code, verifier, signal) {
      const response = await this.fetch("https://dash.cloudflare.com/oauth2/token", {
        method: "POST", credentials: "omit", signal,
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", client_id: clean(clientId, 300), redirect_uri: clean(redirectUri, 1000), code: clean(code, 2000), code_verifier: clean(verifier, 500) })
      });
      const data = JSON.parse(await readBounded(response) || "{}");
      if (!response.ok || !data.access_token) throw new ConnectionError(redact(data.error_description || data.error || "Cloudflare OAuth exchange failed. Your OAuth client may require a confidential client secret; use a scoped API token instead."), { status: response.status, kind: "oauth" });
      return data;
    }
  }
  function githubScopesForPolicy(policy) {
    const cleanPolicy = normalizePolicy(policy);
    const scopes = ["read:user"];
    if (cleanPolicy.write || cleanPolicy.deploy || cleanPolicy.destructive) scopes.push("repo");
    if (cleanPolicy.deploy) scopes.push("workflow");
    return scopes;
  }
  function cloudflareScopesForPolicy(policy) {
    const cleanPolicy = normalizePolicy(policy);
    const scopes = ["zone.read", "dns.read", "workers-scripts.read", "workers-routes.read", "page.read", "pages.metadata_read", "workers-tail.read"];
    if (cleanPolicy.write) scopes.push("dns.write", "workers-scripts.write", "workers-routes.write", "page.write");
    if (cleanPolicy.deploy) scopes.push("workers-scripts.edit", "workers-scripts.content_read", "workers-scripts.metadata_read");
    return [...new Set(scopes)];
  }
  return {
    SERVICES, TOOLS, ACCESS_LEVELS, DEFAULT_GITHUB_ACCOUNT, STORAGE_KEY, SESSION_KEY, AUDIT_KEY,
    ConnectionStore, ConnectionClient, ConnectionError, normalizePolicy, normalizeConnection,
    toolInfo, availableToolDefinitions, githubScopesForPolicy, cloudflareScopesForPolicy, redact, summarize, parseRateLimit
  };
});
