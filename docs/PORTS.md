# System Ports

AgentForge Desktop on Windows and Linux includes a visible **System → Ports** section. Web and Android cannot inspect system processes or control ports; they show that limit honestly and can only open a manually entered localhost service in the side browser.

## What it does

- Lists listening TCP ports with address, exposure, process, and PID when the OS exposes them.
- Searches and filters by exposure.
- Opens a local service in the secure side browser.
- Runs localhost-only TCP/HTTP health checks.
- Starts and stops allowlisted dev-server commands in a chosen project folder, with bounded redacted logs.
- Creates localhost-only TCP forwards.
- Creates authenticated LAN/public HTTP gateways with native main-process approval, random token, 1–60 minute expiry, rate limits, audit, and revoke.
- Creates SSH remote forwards whose remote side binds to `127.0.0.1` only, with approval and expiry.
- Provides a kill switch for every managed server, forward, tunnel, socket, and timer.

## Security defaults

- **Localhost is the default.** Discovery, health checks, dev-server `HOST`, local forwards, and SSH remote binds stay on loopback.
- **No unauthenticated LAN/public exposure.** Raw TCP forwarding is refused outside localhost.
- LAN/public mode is an HTTP gateway bound to all interfaces. It requires native main-process approval and an expiry of at most 60 minutes.
- The gateway token is generated randomly, shown once, stored only as a SHA-256 hash in memory, and never written to audit logs or exports.
- Clients authenticate with `Authorization: Bearer TOKEN`, `X-AgentForge-Token`, or a one-time `?agentforge_token=TOKEN` link that sets an HttpOnly cookie and redirects without the token in the URL.
- Authentication failures and total requests are rate-limited per client address. Connections, request time, logs, and audit entries are capped.
- Revoke/stop, expiry, kill switch, and app quit destroy gateway sockets and listeners.
- “Public” still depends on the user's firewall/router. AgentForge does not create a cloud relay or silently change router/firewall rules.
- Dev-server commands are direct allowlisted executables with no shell operators. Approval is required for the exact command and folder.
- SSH uses `BatchMode`, forward-failure detection, keepalives, and remote localhost binding. It never requests a password in AgentForge; use an SSH agent or identity file.

## OS permissions

- Linux uses fixed `ss -H -ltnp` arguments, with `netstat` fallback. Process owners for other users may be hidden without root.
- Windows uses fixed PowerShell `Get-NetTCPConnection` and `Get-Process` queries. PowerShell policy or OS permissions can limit results.
- macOS development builds use `lsof` when available, although Windows/Linux are the primary desktop targets.
- AgentForge does not elevate itself, bypass firewall policy, or claim a process owner when the OS hides it.

## Lifecycle

Every managed child process, proxy/gateway listener, socket, expiry timer, and health connection is tracked. Stop uses process-tree termination with a bounded force-kill fallback. The kill switch and desktop quit clean up all managed port work so no zombie process or orphaned listener remains.
