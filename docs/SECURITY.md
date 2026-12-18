# Security Model

- Skills are declarative instructions, not executable packages.
- Imports are bounded, schema-validated, provenance-labeled, and secret-scanned.
- Unknown permissions and approval bypasses are rejected.
- External skills remain visually and structurally distinct from A.R.J skills.
- Tool/network/file/external actions require explicit approval.
- Provider URLs reject embedded credentials and public plain HTTP.
- API keys and authorization headers are never exported in skill packs.
- Provider/MCP responses are untrusted, size-capped, timed out, cancellable,
  and rendered without HTML injection.
- Updates with permission/source/license changes require renewed review.

## Secure side browser

- Desktop pages use isolated `WebContentsView` instances and a dedicated partition.
- Browser pages receive no preload, Node access, or AgentForge IPC.
- Downloads and device permissions are blocked. Popups become tabs only for safe http/https URLs.
- Agent-requested navigation requires explicit approval and local audit recording.
- Closing the panel or quitting destroys browser views, iframes, timers, and connections.
- Browser/Android iframe embedding is sandboxed; sites may refuse embedding.

## Visual annotation

- Desktop annotation capture is an explicit user action through validated IPC; browser pages still receive no preload, Node access, or AgentForge IPC.
- Browser/Android cannot capture cross-origin iframes, so the user supplies a screenshot/image.
- Screenshots can contain private information. Nothing is sent until the user attaches and sends a chat message.
- Page query strings/fragments are stripped and secret-like notes are redacted before chat attachment.

## Browser & computer control

- Disabled by default; explicit desktop session required.
- Plan/Ask/Auto/Full policy with per-action approval for sensitive actions in every mode.
- Fixed action allowlist; no arbitrary JavaScript, shell, or unscoped file paths.
- Secret-like typing/clipboard/file content and secret paths are blocked; audit log is redacted and capped.
- Visible indicator, emergency stop shortcut, rate limits, single-action queue, tracked helper cleanup on stop/quit.
- Secure desktops, UAC, elevated windows, and Wayland compositor policy are respected, never bypassed.

## System Ports

- Localhost is the default for discovery, health checks, dev servers, forwards, and SSH remote binds.
- LAN/public raw TCP exposure is refused. Authenticated HTTP gateways require native main-process approval, random token shown once and stored only as a hash, 1–60 minute expiry, rate limits, audit, and revoke.
- Dev-server commands are direct allowlisted executables without shell operators and require approval for the exact command/folder.
- Kill switch and quit terminate managed process trees, listeners, sockets, and timers; no zombie port work remains.

## Permission and fail-closed hardening

- Explicit allow rules and saved/one-time approvals must cover every extracted tool action. A broad `read *` rule cannot authorize MCP, network, edit, shell, connection, browser-control, or other multi-action tools.
- Secret-like non-resource arguments always require one-time approval, including in Auto and Full Access. Secret paths remain hard-denied except for an exact-path allow; encoded, traversal, Windows trailing-dot, and alternate-data-stream variants are recognized.
- Permission-engine failure denies the tool call. Invalid or unconfirmed desktop-control mode/status disables control instead of reusing stale state.
- Shell glob/quote secret-path variants (for example `.env*`, `.en?`, `.e''nv`), environment-dump commands, network access to secret resources, and case-variant permission actions are denied or require approval. Malformed deny-like rules fail closed instead of disappearing, omitted-resource allow rules become ask, and session approvals cannot remember `*`. Connection reads respect explicit deny/ask rules including parent denies.
- Agent browser `navigate` and `inspect` require native main-process per-action approval in Auto and Full Access; renderer-supplied approval flags are ignored. Page popups and sensitive cross-origin redirects/in-page navigation are treated as agent navigation and require approval. Agent tabs are surfaced in the visible browser panel.
- Exports deep-redact secret-like strings across conversations, memory, prompts, activity, media text, snippets, workflows, skills, and code. Import clears companion pairing credentials/requests.
- GitHub/Cloudflare tools execute only from a verified connection. Required numeric IDs must be positive integers; malformed success responses fail closed. Cloudflare verification requires an active token and an accessible account. OAuth state is validated, pending authorization expires after 10 minutes and is consumed once, refresh tokens are not retained, and disconnect/reset failures are reported instead of falsely claiming removal.
- Delete all local data clears workspace data plus connection credentials/audit, pending OAuth, browser history/bookmarks/audit and desktop browser data, layout, drafts, and corrupt-state backups.

## Re-review 3 hardening

- Starting the companion bridge in LAN mode requires native main-process approval; renderer flags are ignored. Pending non-secret tool approvals are published to the paired phone and resolve once; secret approvals stay desktop-only.
- Companion bridge CORS reflects only companion-app origins (`capacitor://localhost`, localhost); there is no wildcard grant. Every bridge IPC channel verifies the sending renderer frame.
- Public-mode URL validation blocks private, reserved, link-local, CGNAT, mapped-IPv6, trailing-dot, and metadata hosts. Fetch redirects are re-validated hop by hop and credentials are stripped on cross-origin redirects.
- Saved session approvals are exact literals, never globs. MCP approvals bind the server identity plus a digest of the exact argument set; a tool-name allow rule alone never authorizes an MCP call.
- Child agents inherit parent ask/deny restrictions and cannot exceed the parent permission mode.
- Malformed deny rules become broad denies, and rule truncation never drops a deny in favour of an allow.
- Delete-all cleanup steps are isolated and failures are reported; one failing store cannot skip connection, browser, control, ports, or approval-ledger cleanup.
- Gateway tokens are always generated in the native main process (renderer-supplied tokens are ignored), shown once, and auto-hidden after 30 seconds or when the window loses focus/visibility.
- Annotation notes are strongly redacted (keys, JWTs, webhooks, PEM blocks) and PNG text/EXIF metadata chunks are stripped before attach/export.
