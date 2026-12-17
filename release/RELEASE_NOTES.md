# AgentForge 1.1.1 by A.R.J

AgentForge is a private AI agent workspace by A.R.J. Windows and Linux desktop is the primary full app; Android is the companion controller for desktop agents, tasks, approvals, and status. There is no Web/PWA release.

## Assets

- `AgentForge-1.1.1-windows-x64.zip` — Windows x64 ZIP containing `AgentForge.exe` and its runtime, unsigned. Unzip and run `AgentForge.exe`; Windows SmartScreen may warn because no trusted Windows code-signing certificate is configured. No NSIS installer is included in this release.
- `AgentForge-1.1.1-linux-x86_64.AppImage` — Linux x64 AppImage, unsigned.
- `AgentForge-1.1.1-linux-amd64.deb` — Linux x64 Debian package, unsigned.
- `AgentForge-1.1.1-linux-x64.tar.gz` — Linux x64 portable archive, unsigned.
- `AgentForge-1.1.1-android.apk` — Android companion APK, signed with the A.R.J Android release key.
- `SHA256SUMS` — SHA-256 checksums for the assets above and these release notes.

## Notes

- Back law: Android hardware Back closes open panels and views immediately, asks Discard/Keep editing when unsaved edits would be lost, and asks Stay/Exit on the main screen instead of exiting silently. Closing the desktop window also asks Stay/Exit, with a warning when an agent run is active or Code Studio drafts are unsaved.
- Desktop process cleanup hardened: dev servers, SSH tunnels, and control helpers are tree-killed on stop/quit/timeout, including grandchildren orphaned by an exited parent. The Windows ZIP is portable: keep the previous folder as your rollback, and delete `%APPDATA%\AgentForge` yourself for a full uninstall. This build has not been run on a real Windows host yet.
- Official downloads: https://github.com/ARJ-CODEX/agentforge/releases (tag `v1.1.1`). Verify every asset against `SHA256SUMS` before installing or running it.
- No Pro checkout, sponsor link, crypto gateway, or wallet address is configured in this release, and no payment is taken in the app.
- Proprietary A.R.J license. All rights reserved.
