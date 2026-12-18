# Desktop companion architecture

Owner: A.R.J · GitHub: https://github.com/ARJ-CODEX

AgentForge's primary full app is Windows and Linux desktop. Android/phone is a companion controller for desktop agents, tasks, approvals, status, and sending files/photos. Heavy execution stays on desktop.

## Bridge

The Electron desktop shell can start an opt-in local/LAN HTTP bridge on port 47831. Localhost mode binds `127.0.0.1` for same-device testing. Private LAN mode binds all interfaces so a phone on the same trusted Wi-Fi/LAN can connect to the desktop private IP address. There is no cloud relay.

Endpoints:

- `POST /v1/pairing/requests` — phone sends device name, one-time code, and requested scopes.
- `GET /v1/pairing/requests/{id}` — phone checks approval with the pairing code header and collects its token once.
- `GET /v1/status` — scoped desktop status, agents, tasks, approvals.
- `POST /v1/tasks` — queue a task on desktop.
- `POST /v1/approvals/{id}/decision` — approve or decline a desktop approval request.
- `POST /v1/attachments` — queue attachment metadata/extracted text/preview from phone to desktop.

## Security

- Pairing code expires in 10 minutes; only its SHA-256 hash is given to the bridge.
- Desktop approval is required before a token is issued.
- Tokens are scoped (`status`, `agents`, `tasks`, `approvals`, `files`), random, shown to the phone once, and stored on desktop only as hashes in memory.
- Pairing attempts are rate-limited; request bodies are size-capped; responses are no-store JSON.
- Pause/revoke deletes the desktop token record. Disconnect on the phone removes its local token. Companion tokens are excluded from exports.
- Do not expose the bridge to the public internet. Non-LAN use requires HTTPS/TLS through a trusted setup. LAN HTTP is for trusted private networks only.
- If the bridge does not answer, the phone shows unreachable/not-connected states and labels local data as preview, never as live desktop data.

## Packaging priority

Windows NSIS/portable and Linux AppImage/deb/tar.gz are the primary release artifacts. Android remains a companion/control build with the same shared UI foundation, clear pairing/status screens, camera/photo sending, and honest offline/unreachable states.

## Auto-refresh (1.2.0)

While the Companion view is visible and the phone is paired (or the desktop bridge is running), status refreshes about every 5 seconds with a visible last-updated time. Polling pauses when the view or app is hidden, backs off exponentially after errors (5s to 60s cap), never re-renders over text being typed, and its timer is cleared on view leave, disconnect, and app cleanup. Manual refresh remains available and auto-refresh can be paused. There is no QR pairing or mDNS discovery yet; the bridge URL is entered manually, and the phone token remains in local app storage (excluded from exports).
