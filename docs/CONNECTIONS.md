# Connections

Owner: A.R.J · GitHub: https://github.com/ARJ-CODEX

## GitHub and Cloudflare connections

Open **System → Connections**. AgentForge has its own secure connection flow and never extracts or reuses a credential from another app. For GitHub, the expected account defaults to **ARJ-CODEX**; use a fine-grained token limited to selected repositories or your own GitHub App/OAuth client ID with device flow. **Test public access** safely checks a public repository without any credential and does not prove private access. For Cloudflare, use a scoped API token (never the Global API Key) or your own OAuth client with authorization code + PKCE.

Enter tokens only in the password field, never in chat. Session-only storage is the default; persistent storage keeps the credential in this browser/app profile until Disconnect. Credentials are kept in a separate local store and excluded from workspace backups, chat exports, and audit logs. Disconnect removes the local credential; revoke it at the provider to invalidate it everywhere.

Read access is enabled by default. Write, deploy, and destructive access must be enabled in the connection policy and still require approval for every agent tool call, including in Full Access mode. GitHub tools cover account, repositories, issues, pull requests/reviews, Actions runs/workflows/dispatch/rerun/cancel, and releases. Cloudflare tools cover token/account verification, zones, DNS, Pages projects/deployments/logs/retry/rollback/delete, Workers scripts/deployments/deploy/delete, and Workers tail sessions. Rate-limit, permission, account-mismatch, and provider errors are shown honestly; responses are size-capped and secrets are redacted.

Official API references: GitHub REST API and OAuth device flow documentation; Cloudflare API v4, API tokens, OAuth clients, Pages, Workers, DNS, and Workers tail documentation. No credential is bundled or invented.

## Verification, OAuth state, and reset

Tools are unavailable until verification succeeds; setup-required, error, and disconnected states cannot execute read, write, deploy, or destructive calls. Required issue/pull-request numbers and workflow-run/release IDs must be positive integers and are rejected before any network request when missing or malformed.

Cloudflare OAuth authorization is bound to the client ID, redirect URI, PKCE verifier, policy, persistence choice, and account ID captured when authorization starts. Paste the full returned callback URL, or paste the code plus returned state. State is compared before exchange, pending authorization expires after 10 minutes, and it is deleted on success, failure, cancel, disconnect, and delete-all. Refresh tokens are not retained because AgentForge does not implement silent refresh; reconnect when access expires.

Disconnect verifies both local stores were updated and reports failure if storage cannot be cleared. Delete all local data removes connection credentials and audit data from persistent and session storage.
