"use strict";
(function () {
  const C = window.AgentForgeConnections;
  let store = null, client = null, pollTimer = 0, pollController = null;
  function ensure() {
    if (!store) { store = new C.ConnectionStore(); client = new C.ConnectionClient(store); }
    return { store, client };
  }
  function stopPolling() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = 0;
    if (pollController) pollController.abort();
    pollController = null;
  }
  window.addEventListener("beforeunload", stopPolling);
  function render(main, helpers) {
    const { el, button, field, input, checkbox, pageHead, toast, logActivity, confirmAction, openExternal } = helpers;
    ensure();
    const rerender = () => { main.replaceChildren(); render(main, helpers); };
    main.append(pageHead("Connections", "Connect GitHub and Cloudflare inside AgentForge. Credentials stay in a separate local store and are excluded from backups and exports."));
    const warning = el("section", "card connection-warning");
    warning.append(el("h3", "", "Credential safety"),
      el("p", "", "Never paste a token into chat. Enter it only in the password field below. Session storage is the default; persistent storage keeps the credential in this browser/app profile until you disconnect. Anyone with access to the unlocked profile may be able to use it."));
    main.append(warning);
    const grid = el("div", "grid two connections-grid");
    grid.append(serviceCard("github"), serviceCard("cloudflare"));
    main.append(grid);
    const auditCard = el("section", "card");
    auditCard.append(el("h3", "", "Connection audit"));
    const rows = store.auditLog();
    if (!rows.length) auditCard.append(el("p", "muted", "No connection activity yet."));
    for (const row of rows.slice(0, 30)) {
      auditCard.append(el("p", "muted connection-audit-row",
        `${new Date(row.at).toLocaleString("en-GB")} · ${row.service} · ${row.action} · ${row.access} · ${row.result}${row.detail ? ` · ${row.detail}` : ""}`));
    }
    if (rows.length) auditCard.append(button("Clear audit log", "secondary-button compact", () => { store.clearAudit(); rerender(); }));
    main.append(auditCard);

    function serviceCard(service) {
      const meta = C.SERVICES[service], connection = store.get(service);
      const card = el("article", `card connection-card connection-${service}`);
      const head = el("div", "connection-head");
      head.append(el("span", "connection-mark", service === "github" ? "GH" : "CF"),
        el("div", "", ""), el("span", `connection-status ${connection.status}`, connection.status.replace("-", " ")));
      head.children[1].append(el("h3", "", meta.label),
        el("p", "muted", connection.accountName ? `Account: ${connection.accountName}` : service === "github" ? `Expected account: ${connection.expectedAccount}` : "No account verified yet"));
      card.append(head, el("p", "muted", meta.setup));
      if (connection.error) card.append(el("p", "connection-error", connection.error));
      if (connection.rateLimit && (connection.rateLimit.limit || connection.rateLimit.remaining)) {
        card.append(el("p", "muted small", `Rate limit: ${connection.rateLimit.remaining}/${connection.rateLimit.limit || "?"} remaining${connection.rateLimit.resetAt ? ` · resets ${new Date(connection.rateLimit.resetAt).toLocaleString("en-GB")}` : ""}`));
      }
      if (connection.scopes.length) card.append(el("p", "muted small", `Granted scopes: ${connection.scopes.join(", ")}`));

      const policyBox = el("fieldset", "connection-policy");
      policyBox.append(el("legend", "", "AgentForge access policy"));
      const policyChecks = {};
      for (const level of C.ACCESS_LEVELS) {
        const check = checkbox(level[0].toUpperCase() + level.slice(1), connection.policy[level]);
        if (level === "read") check.box.disabled = true;
        policyChecks[level] = check.box;
        policyBox.append(check.label);
      }
      policyBox.append(el("p", "muted small", "Write, deploy, and destructive tool calls always require approval, even in Full Access mode."));
      card.append(policyBox);
      const readPolicy = () => Object.fromEntries(C.ACCESS_LEVELS.map((level) => [level, policyChecks[level].checked]));

      const persistence = helpers.select([["session", "This session only (recommended)"], ["persistent", "Keep on this device"]], connection.persistence);
      card.append(field("Credential storage", persistence));
      let expected = null, accountId = null;
      if (service === "github") {
        expected = input(connection.expectedAccount || C.DEFAULT_GITHUB_ACCOUNT, "text", "ARJ-CODEX");
        card.append(field("Expected GitHub account", expected, "Connection verification fails if another account is used."));
      } else {
        accountId = input(connection.accountId || "", "text", "Optional account ID");
        card.append(field("Cloudflare account ID", accountId, "Optional. Verification fills it from the first accessible account when empty."));
      }

      const token = input("", "password", service === "github" ? "Fine-grained token" : "Scoped API token");
      token.autocomplete = "new-password";
      card.append(field("Token", token, "Password field only. The value is cleared after connecting and never shown again."));
      const actions = el("div", "row connection-actions");
      const connect = button(connection.token ? "Replace token & verify" : "Connect token & verify", "primary-button", async () => {
        if (!token.value.trim()) { toast("Enter a token in the password field.", "error"); token.focus(); return; }
        connect.disabled = true; connect.textContent = "Verifying…";
        try {
          store.set(service, {
            token: token.value.trim(), method: "token", status: "setup-required", policy: readPolicy(),
            persistence: persistence.value, expectedAccount: expected ? expected.value.trim() : connection.expectedAccount,
            accountId: accountId ? accountId.value.trim() : connection.accountId, connectedAt: Date.now(), error: ""
          });
          token.value = "";
          const result = await client.verify(service);
          logActivity("connection", `${meta.label} connected and verified in AgentForge.`);
          toast(`${meta.label} connected: ${result.login || result.accounts?.[0]?.name || "verified"}`, "success");
          rerender();
        } catch (error) {
          token.value = "";
          store.set(service, { status: "error", error: C.redact(error.message) });
          toast(C.redact(error.message), "error"); rerender();
        }
      });
      actions.append(connect);
      if (connection.token) {
        actions.append(button("Test connection", "secondary-button", async () => {
          try { await client.verify(service); toast(`${meta.label} connection is healthy.`, "success"); rerender(); }
          catch (error) { store.set(service, { status: "error", error: C.redact(error.message) }); toast(C.redact(error.message), "error"); rerender(); }
        }));
        actions.append(button("Disconnect", "danger-button", () => confirmAction(`Disconnect ${meta.label}`,
          "Remove the credential from AgentForge on this device? This does not revoke it at the provider; use the provider revoke page for that.", "Disconnect", () => {
            stopPolling(); store.disconnect(service); store.audit({ service, action: "disconnect", access: "write", resource: meta.label, result: "success" });
            logActivity("connection", `${meta.label} disconnected locally.`); rerender();
          })));
      }
      actions.append(button("Create token", "secondary-button", () => openExternal(meta.tokenUrl)),
        button("Revoke at provider", "secondary-button", () => openExternal(meta.revokeUrl)));
      card.append(actions);

      if (service === "github") {
        const publicBox = el("div", "connection-subbox");
        const owner = input(connection.expectedAccount || C.DEFAULT_GITHUB_ACCOUNT, "text", "Account");
        const repo = input("agentforge", "text", "Repository");
        const output = el("p", "muted small", "Public test does not use any credential and does not prove private repository access.");
        publicBox.append(el("h4", "", "Safe public repository test"), field("Account", owner), field("Repository", repo),
          button("Test public access", "secondary-button", async () => {
            output.textContent = "Testing public access…";
            try {
              const result = await client.testGitHubPublic(owner.value, repo.value);
              output.textContent = `Public access OK: ${result.repository} · default branch ${result.defaultBranch} · authenticated: no`;
              store.audit({ service, action: "github_public_repository_test", access: "read", resource: result.repository, result: "success" });
            } catch (error) { output.textContent = C.redact(error.message); }
          }), output);
        card.append(publicBox);
        card.append(oauthGithub(readPolicy, persistence, expected, rerender, helpers));
      } else {
        card.append(oauthCloudflare(readPolicy, persistence, accountId, rerender, helpers));
      }

      const tools = C.TOOLS.filter((item) => item.service === service);
      const details = el("details", "connection-tools");
      details.append(el("summary", "", `${tools.length} agent tools`));
      for (const item of tools) details.append(el("p", "muted small", `${item.name} · ${item.access} · ${item.description}`));
      card.append(details);
      return card;
    }

    function oauthGithub(readPolicy, persistence, expected, rerender, helpers) {
      const box = el("div", "connection-subbox");
      const clientId = input(store.get("github").clientId || "", "text", "GitHub App/OAuth client ID");
      const status = el("p", "muted small", "Device flow needs your own GitHub App/OAuth client with device flow enabled. Client ID is not a secret.");
      box.append(el("h4", "", "OAuth device flow"), field("Client ID", clientId),
        button("Start device authorization", "secondary-button", async () => {
          stopPolling();
          try {
            const policy = readPolicy(), scopes = C.githubScopesForPolicy(policy);
            const start = await client.githubDeviceStart(clientId.value, scopes);
            status.textContent = `Open ${start.verification_uri} and enter code ${start.user_code}. Waiting for approval…`;
            openExternal(start.verification_uri);
            pollController = new AbortController();
            const deadline = Date.now() + Number(start.expires_in || 900) * 1000;
            let interval = Math.max(5, Number(start.interval || 5));
            const poll = async () => {
              if (Date.now() > deadline) { status.textContent = "Device code expired. Start again."; return; }
              try {
                const result = await client.githubDevicePoll(clientId.value, start.device_code, pollController.signal);
                if (result.access_token) {
                  store.set("github", { token: result.access_token, refreshToken: result.refresh_token || "", method: "oauth",
                    clientId: clientId.value.trim(), scopes: String(result.scope || scopes.join(" ")).split(/[ ,]+/).filter(Boolean),
                    policy, persistence: persistence.value, expectedAccount: expected.value.trim() || C.DEFAULT_GITHUB_ACCOUNT,
                    status: "setup-required", connectedAt: Date.now(), error: "" });
                  await client.verify("github");
                  logActivity("connection", "GitHub connected with OAuth device flow.");
                  toast("GitHub connected with OAuth.", "success"); rerender(); return;
                }
                if (result.error === "slow_down") interval += 5;
                pollTimer = setTimeout(poll, interval * 1000);
              } catch (error) { status.textContent = C.redact(error.message); }
            };
            pollTimer = setTimeout(poll, interval * 1000);
          } catch (error) { status.textContent = C.redact(error.message); }
        }),
        button("Cancel authorization", "secondary-button", () => { stopPolling(); status.textContent = "Authorization cancelled."; }), status);
      return box;
    }
    function oauthCloudflare(readPolicy, persistence, accountId, rerender, helpers) {
      const box = el("div", "connection-subbox");
      const clientId = input(store.get("cloudflare").clientId || "", "text", "Cloudflare OAuth client ID");
      const redirect = input("", "url", "https://your-app.example/oauth/callback");
      const code = input("", "password", "Authorization code");
      const status = el("p", "muted small", "OAuth needs your own Cloudflare client and registered redirect URI. If it requires a client secret, use a scoped API token instead; never enter a client secret here.");
      let verifier = "", stateValue = "";
      const random = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const challengeFor = async (value) => {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
        return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      };
      box.append(el("h4", "", "OAuth authorization code + PKCE"), field("Client ID", clientId), field("Redirect URI", redirect),
        button("Open Cloudflare authorization", "secondary-button", async () => {
          if (!clientId.value.trim() || !redirect.value.trim()) { toast("Enter OAuth client ID and redirect URI.", "error"); return; }
          verifier = random(); stateValue = random();
          sessionStorage.setItem("agentforge.cloudflare.oauth", JSON.stringify({ verifier, state: stateValue, clientId: clientId.value.trim(), redirectUri: redirect.value.trim() }));
          const url = client.cloudflareOAuthUrl(clientId.value, redirect.value, C.cloudflareScopesForPolicy(readPolicy()), stateValue, await challengeFor(verifier));
          status.textContent = "Authorize in Cloudflare, then paste only the returned authorization code below.";
          openExternal(url);
        }),
        field("Authorization code", code),
        button("Exchange code & verify", "secondary-button", async () => {
          try {
            const saved = JSON.parse(sessionStorage.getItem("agentforge.cloudflare.oauth") || "{}");
            const result = await client.cloudflareOAuthExchange(clientId.value || saved.clientId, redirect.value || saved.redirectUri, code.value, verifier || saved.verifier);
            code.value = ""; sessionStorage.removeItem("agentforge.cloudflare.oauth");
            store.set("cloudflare", { token: result.access_token, refreshToken: result.refresh_token || "", method: "oauth",
              clientId: clientId.value.trim(), accountId: accountId.value.trim(), policy: readPolicy(), persistence: persistence.value,
              scopes: String(result.scope || "").split(/[ ,]+/).filter(Boolean), status: "setup-required", connectedAt: Date.now(), error: "" });
            await client.verify("cloudflare");
            logActivity("connection", "Cloudflare connected with OAuth.");
            toast("Cloudflare connected with OAuth.", "success"); rerender();
          } catch (error) { code.value = ""; status.textContent = C.redact(error.message); }
        }), status);
      return box;
    }
  }
  window.AgentForgeConnectionsUI = {
    render,
    stopPolling,
    toolDefinitions: () => { ensure(); return C.availableToolDefinitions(store); },
    execute: async (name, args, signal) => { ensure(); return client.execute(name, args, signal); },
    toolInfo: (name) => C.toolInfo(name),
    status: () => { ensure(); return { github: store.get("github").status, cloudflare: store.get("cloudflare").status }; }
  };
})();
