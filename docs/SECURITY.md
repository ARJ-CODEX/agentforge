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
- Web/Android iframe embedding is sandboxed; sites may refuse embedding.

## Visual annotation

- Desktop annotation capture is an explicit user action through validated IPC; browser pages still receive no preload, Node access, or AgentForge IPC.
- Web/Android cannot capture cross-origin iframes, so the user supplies a screenshot/image.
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
- LAN/public raw TCP exposure is refused. Authenticated HTTP gateways require explicit approval, random token shown once and stored only as a hash, 1–60 minute expiry, rate limits, audit, and revoke.
- Dev-server commands are direct allowlisted executables without shell operators and require approval for the exact command/folder.
- Kill switch and quit terminate managed process trees, listeners, sockets, and timers; no zombie port work remains.
