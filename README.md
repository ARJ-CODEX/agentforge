# AgentForge

![AgentForge icon](icon-192.png)


AgentForge is a private AI agent workspace by A.R.J. The primary full app is Windows and Linux desktop; Android/phone is a companion controller for desktop agents, tasks, approvals, status, and sending files/photos. The shared interface is packaged natively for each platform; there is no Web/PWA release.

Owner: A.R.J

It combines specialist agents, persistent memory, a local knowledge base, tasks, workflows, Code Studio, built-in tools, remote MCP tools, and a Create studio for image, video, audio, and written content generation.

<!-- download-status:start -->
## Download

**Current version:** 1.2.18 (2026-12-26)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/agentforge/releases) (tag `v1.2.18`)

AgentForge is a native downloadable app by A.R.J. Windows and Linux desktop is the primary full app; Android is the companion controller. There is no Web/PWA release.

| Platform | Availability | Install |
| --- | --- | --- |
| Android | `AgentForge-1.2.18-android.apk`, signed with the A.R.J Android release key | Install the APK on Android. It is the companion controller for a paired Windows/Linux desktop. |
| Windows x64 | `AgentForge-1.2.18-windows-x64.zip`, unsigned | Unzip and run `AgentForge.exe`. Windows SmartScreen may warn because no trusted Windows code-signing certificate is configured. |
| Linux x64 | `AgentForge-1.2.18-linux-x86_64.AppImage`, `AgentForge-1.2.18-linux-amd64.deb`, and `AgentForge-1.2.18-linux-x64.tar.gz`, unsigned | Make the AppImage executable and run it, install the `.deb` with your package manager, or extract the `.tar.gz` and run the executable inside. |

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release and no payment is taken in the app. To support A.R.J voluntarily, use the coffee icon in the app or the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes, and [docs/RELEASE_POLICY.md](docs/RELEASE_POLICY.md) for the test gate, checksum, and signing policy (Windows/Linux signing activates only when the owner supplies a real certificate/key; until then those builds are unsigned). Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Back button and exiting

Back inside AgentForge works immediately: it closes the open panel, sheet, or view and returns to the previous screen. Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. If unsaved changes or a running operation would be lost, the prompt says so clearly, and unsaved edits ask **Discard** or **Keep editing** instead of being lost silently.

## Features

- Multiple specialist agents with separate instructions and provider settings
- Prominent **New Chat** button that always creates a separate conversation in the selected folder/project and agent
- Conversation folders/projects with create, rename, delete, move, pin/unpin, archive/unarchive, and search across title, messages, and folder
- Export/import a single chat, a folder, or all chats as JSON or Markdown with preview, Merge, Replace, immediate Undo, hostile-file validation, and no secrets
- Attachments by file picker, camera/photo, drag/drop, and paste: images, PDF, text, Markdown, CSV, JSON, code files, and safe ZIP archives with previews, bounded extraction, secret/binary/hostile validation, and context-budget accounting
- Animated context usage bar (estimated used input, output reserve, remaining, 70/85/95% warnings) and daily/weekly/monthly provider/model usage bars with user limits, local-ledger labels, provider-header quota when officially exposed, reset times, and unknown-limit honesty
- Desktop companion bridge: opt-in local/LAN pairing code, desktop approval, scoped token, pause/revoke, status/agents/tasks/approvals, and phone-to-desktop file/photo sending; no cloud relay and no fake remote connection
- Demo / Connection Test provider, clearly labeled and never presented as real AI
- Complete prompt library with favorites, tags, categories, variables, templates, history, import, and export
- 18 provider presets with adapter-aware chat, streaming, tool calling, model discovery where supported, rate-limit/error handling, and honest capability states
- API protocol selector with exactly six options: OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Generative AI, OpenAI Compatible, and Ollama
- User-configurable input context token limit and maximum output tokens per provider/model, with presets and custom shorthand values such as `128k` and `1m`; input is estimated, oldest history is truncated first with a warning, and work intensity may request less output than the configured maximum
- Skills section with fourteen exclusive first-party A.R.J skills plus safely importable external/community skills: catalog search, categories, source labels, permission review, install/update/uninstall, global and per-agent activation, import/export
- Automatic **Calendar** scheduling: agent tasks and reminders by date/time (once, daily, weekly), persisted locally with create/edit/cancel/run-now; fires while AgentForge runs, with missed items firing once on next start (not an OS alarm)
- Eco, Balanced, Deep, and Max work-intensity modes that adapt to each provider/model: native reasoning fields are sent only when known to be supported, otherwise AgentForge falls back to token, tool-round, time, parallel-tool, and verification budgets
- Ollama local and private-network providers
- Persistent local memory with tags and pinning
- Local document knowledge base with passage search
- Streaming conversations (SSE for OpenAI-compatible providers, NDJSON for Ollama) with cancellation that keeps the partial response, and local history
- Real model tool calling in chat: built-in tools (calculator, date/time, text transforms, memory/knowledge search, save memory, create task) and enabled MCP server tools, every call shown with arguments and executed only after explicit user approval; declining lets the model continue; providers that reject tools or streaming are retried without them
- Tasks and repeatable multi-step workflows
- Code Studio with local projects, multi-file tabs, syntax preview, outline, search/replace, snippets, checkpoints, JSON/ZIP import-export, public GitHub import, AI explain/refactor/fix/test/review, diff Apply/Reject, command planning, and approved MCP execution
- Safe built-in calculator, date/time, text tools, and quick memory
- Remote MCP client over Streamable HTTP with paginated tool discovery, mandatory approval for every tool call, timeouts, and cancellation
- Create studio with prompt templates, negative prompts, size, aspect ratio, duration, voice, and format controls
- Media job queue with progress, cancellation, retry, history, gallery, preview/playback, metadata, and download/export; generated media bytes are stored in IndexedDB so they cannot exhaust the local-storage workspace quota, and backups include the media
- Import, export, backup, activity log, and usage estimates
- Calm grouped navigation (**Work / Library / System** accordion): chats and folders stay in Work, every other item opens its own dedicated section; Back and Close controls, Escape handling, stacked dialogs that preserve underlying forms, and browser history navigation
- Dark and light themes, a chat text box in glossy red (default), gray, black, or white with quick swatches and a Settings choice, storage-size reporting in Settings, and, when the shared interface is served over HTTPS or localhost, a service-worker update prompt before reloading
- Unsaved-change confirmation only when information could be lost
- Pro / Support page with a complete Free plan, planned Pro entitlements, and license-key format/checksum validation with pending-verification state (no Pro checkout is configured or invented; voluntary support goes through the coffee icon / official donate page)
- No external JavaScript dependencies or CDN assets

## Browser & computer control

On Windows/Linux desktop, **Control** can enable a visible, revocable session for internal-browser actions (tabs, navigate, inspect, screenshot, click, type, key, scroll) and computer actions where OS APIs allow (screenshot, window titles, AgentForge focus, allowlisted app launch, mouse/keyboard, clipboard, and file actions inside user-configured folders). Control is off by default. Plan is read-only; Ask approves every action; Auto / Safe allows safe status and navigation-history actions; agent navigate/inspect always require approval; Full Access still asks for sensitive actions. Emergency stop is available in the app, in the always-on-top indicator, and with Ctrl+Alt+Shift+Escape. Actions are rate-limited and recorded in a redacted local audit log. Windows secure desktops/elevated windows and Linux Wayland restrictions can block OS input; Android and browser contexts cannot control the computer. See `docs/CONTROL.md`.

## Secure side browser

Clicking an external web link or web app opens the **Browser panel** on the right side of AgentForge; on a phone it opens as a full-screen sheet. It provides tabs, address/search, Back, Forward, Reload, Stop, bookmarks, history, zoom in/out/reset, responsive Phone/Tablet/Desktop widths, expand/restore, Open externally, loading/error states, and Close. On desktop the panel opens at a narrower 440px by default instead of half the screen. Drag the glowing edge handle of the sidebar or browser panel with mouse or touch to resize smoothly (sidebar 220–420px, browser 340–820px), release near a snap width for an animated snap, double-click a handle to reset, use the edge button or Enter on a focused handle to collapse/expand, and use arrow keys (Shift for larger steps), Home, and End for keyboard resizing. Widths and collapsed states persist locally. On a phone the drawer and full-screen browser sheet are unchanged.

On Windows/Linux desktop, pages run in isolated Electron `WebContentsView` instances with a dedicated browser partition, no preload, no Node access, blocked downloads, and denied device permissions. Agent-requested navigation requires explicit approval and is recorded in a local audit list. Closing the panel destroys page views/iframes and clears timers; quitting destroys every browser view.

In a browser context or on Android, the panel uses a sandboxed iframe. Some sites refuse embedding with frame protections; AgentForge reports that limit and offers **Open externally** instead of pretending the page loaded.

### Visual annotation for exact edits

Choose **Annotate** in the Browser panel, or **Annotate** on an image attachment. Draw an **arrow**, **box**, **circle**, or **pen** stroke; place **numbered markers**; add **text notes**; then undo, redo, clear, export an annotated PNG, or **Attach to chat**. The agent receives the annotated image plus structured coordinates (normalized 0-1000 and image pixels), notes, page title/URL when available, viewport, and element label/selector context when supplied, so it can identify the exact edit location. Mouse, touch, and keyboard are supported.

On Windows/Linux desktop, Annotate captures the isolated browser view. In a browser context or on Android, cross-origin pages cannot be captured safely from an iframe, so AgentForge asks for a screenshot/image instead of pretending to read the page. Screenshots can contain private information: nothing is sent until you attach and send the chat message. Page query strings/fragments and secret-like notes are redacted.

## System Ports

On Windows/Linux desktop, open **System → Ports** to list listening TCP ports, search/filter by exposure, open a local service in the side browser, and run localhost-only health checks. Process owners may be hidden by OS permissions; AgentForge reports that honestly and never elevates itself.

You can start an allowlisted dev-server command in a chosen project folder after native main-process approval. `HOST` is forced to `127.0.0.1`, logs are bounded and redacted, and Stop terminates the process tree. Local forwarding binds to `127.0.0.1` by default.

LAN/public exposure is never unauthenticated and raw TCP exposure is refused. It requires native main-process approval, a random token shown once, 1–60 minute expiry, per-client rate limits, audit, and revoke/stop. SSH tunnels require native main-process approval and expiry and bind the remote side to `127.0.0.1` only. The Ports kill switch and app quit stop every managed server, forward, tunnel, socket, and timer. Browser contexts and Android cannot list processes or control ports; they only open a manually entered localhost service. See `docs/PORTS.md`.

## Code Studio

Code Studio is a local, dependency-free coding workspace. It supports Web, Node, Python, and blank templates; multi-file editing with autosaved drafts and explicit Save; syntax preview and outline; project search/replace; snippets; checkpoints; JSON and ZIP import/export; and read-only public GitHub repository import with size and secret-path limits.

AI coding uses the configured provider with ranked context (active file, open tabs, unsaved drafts, task-named files, referenced files, and test counterparts first). Actions include Plan first with a tickable checklist, Implement (multi-file), Explain, Refactor, Fix bugs, Generate tests, and Review. Multi-file proposals show a per-file diff with validation warnings and selective apply; applying creates one checkpoint and one batch undo step as unsaved drafts. A proposal is bound to its project and base file content; if a file changes after generation, that file is blocked so newer edits are never overwritten. Truncated, duplicate, secret-path, and unlabeled code blocks are rejected.

Agents in chat can use clean-room coding tools on the active project (list/read/search files, static problem checks, exact-match edit, guarded write) after approval, and on Windows/Linux desktop can run one allowlisted test/build command with no shell, native approval, workspace-folder guard, timeout, and process-tree cleanup. Browser and Android never execute shell commands: paste test output into the fix loop or use an explicitly approved MCP tool. The composer message box grows with your draft so the full text stays visible (capped, then it scrolls internally) and shows a live pre-send token/budget estimate, global keyboard shortcuts are listed under `Ctrl/Cmd+?`, and the Companion view auto-refreshes while visible and paired with error backoff.

Code Studio does not claim to be a full language-server IDE. It has no debugger, semantic IntelliSense, private GitHub import, Git push, or full interactive (PTY) terminal. The chat **Terminal** panel and the Code Studio command runner instead run one allowlisted test/build command at a time on Windows/Linux desktop, with no shell, native approval, and read-only git only. Multi-file editing, per-file diff review, checkpoints, and batch undo are implemented as described above.

## Create studio

Image generation uses an OpenAI-compatible `/images/generations` endpoint. Speech generation uses `/audio/speech`. Written content uses the configured text provider. Video generation uses a provider-compatible `/videos/generations` endpoint that returns a downloadable MP4 or WebM URL; provider-specific asynchronous polling APIs are not silently assumed.

The Demo / Connection Test provider creates clearly labeled local test media only: an SVG placeholder for image/video jobs, a short WAV test tone for audio, and a labeled content draft. It does not present placeholder output as AI-generated media.

Remote media URLs, MIME types, and sizes are validated before storage. Generated media is capped at 8 MB per asset, with bounded job and gallery history.

## MCP

AgentForge supports remote MCP servers over Streamable HTTP, including JSON and SSE responses, session headers, authorization headers, `initialize`, `tools/list`, and `tools/call`.

Desktop MCP servers that use local `stdio` cannot run directly inside Android or a browser sandbox. Those servers require a separate bridge that exposes them through Streamable HTTP.

## Pro and support

Open **Pro / Support** in the app. Free includes every feature available today and needs no account or license key. Planned Pro extras exist only as entitlement definitions; they are not available or sold yet.

License keys use the format `AF-PRO-XXXX-XXXX-XXXX-XXXX`. The app validates format and checksum locally and stores only a masked key as **pending verification**, because no license-verification service is configured in this build. A format check is not proof of purchase and never unlocks Pro by itself. To support A.R.J voluntarily, use the coffee icon in the app or the official donate page (https://arj-donate.pages.dev). Never send money or crypto to any other address or page claiming to represent AgentForge or A.R.J. See `docs/PRO_SUPPORT.md` for the Pro architecture.

## Platforms

### Shared web interface (no public Web/PWA release)

No Web/PWA build is published as an official download; the official downloads are the native Android, Windows, and Linux builds above. Implemented in source, the shared interface includes a web app manifest and a service worker. If you serve the repository root yourself over HTTPS or localhost for development or self-hosting, the service worker precaches only the small app shell, enables offline use after the first successful load, and prompts before activating an update. That self-served copy is not an official AgentForge release.

### Android

The `mobile` directory contains Capacitor configuration. A staging script copies only the web shell assets into `mobile/www` before sync, so documentation, tests, and repository files are not bundled into the APK. Cleartext traffic and mixed content are enabled only so local/private-network HTTP providers (for example LAN Ollama or MCP) can connect from Android; the app itself rejects plain HTTP to public hosts, so public providers must still use HTTPS. The Android project is generated and synced from the staged assets, then built as a release APK and signed with the A.R.J Android release key. No signing secret is included in the repository.

### Windows

The `desktop` directory contains a secure Electron shell and electron-builder configuration. This release ships the Windows x64 app as a ZIP containing `AgentForge.exe` and its runtime; NSIS installer and portable targets are configured in source for a Windows build host.

Windows builds are unsigned unless the owner supplies a code-signing certificate through a secure release process. Unsigned executables may trigger operating-system warnings.
- Windows: the ZIP is portable and unsigned; SmartScreen may warn. There is no installer and no auto-updater in this release. To update, download the new ZIP, verify `SHA256SUMS`, unzip it to a new folder, and keep the previous folder until the new version starts correctly; that previous folder is your rollback. To uninstall, delete the unzipped folder; app data remains under `%APPDATA%\AgentForge` until you delete it yourself, so your workspace survives updates and reinstalls. Long and non-ASCII folder paths are supported; if Windows reports a path-length error, move the folder closer to the drive root. At 150-200% display scaling the window clamps to the visible work area.

### Linux

The same secure Electron shell builds Linux x64 AppImage, Debian package (`.deb`), and portable `.tar.gz` artifacts with a desktop entry and AgentForge icon. The GitHub Actions Linux workflow builds all three on `ubuntu-latest`.

Linux artifacts are not signed releases. Verify checksums from the official release before installing, and expect distribution-specific dependency prompts for the `.deb` package.

## Skills, providers, and work intensity

Skills are declarative instructions only. The fourteen first-party A.R.J skills are: App Building, Bug Hunting and Heavy Testing, Research, Coding, Writing and Content, Icon and Visual Design, GitHub Release, Data Safety and Privacy, ARJO and FORGE App Development, Web App Heavy Testing, App Icon Framing, Capacitor Android Development, Desktop App Development, and MCP Client Development. They contain only general A.R.J rules and methods — no private information, credentials, or conversation details. First-party skills are original A.R.J content. External skills keep their own source, owner, license, and review status; they install disabled, cannot run arbitrary code, cannot receive secrets, and cannot bypass explicit tool approval.

Provider presets cover major cloud APIs, gateways, local servers, and custom compatible endpoints. When adding or editing a provider, choose the API protocol explicitly: OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Generative AI, OpenAI Compatible, or Ollama. Capabilities vary by model and account. Model discovery is offered only where the selected protocol/preset supports it. One cloud preset requires request signing that is unavailable in the browser/Android shell, so AgentForge reports setup-required instead of pretending it works.

Each provider/model also has an **Input context token limit** and **Maximum output tokens**. Model discovery auto-sets both from the limits the provider reports for the chosen model (for example Gemini `inputTokenLimit`/`outputTokenLimit`, Anthropic `max_input_tokens`/`max_tokens`, OpenRouter/Groq context and completion limits); manual override stays available and unreported limits are never guessed. Use a preset or a custom value such as `128k`, `200k`, or `1m`. The input limit covers the estimated system prompt, history, tool definitions, and tool results; AgentForge removes oldest history first, preserves tool-call/result groups, and warns when truncation happens. Token counts are estimates unless the provider returns exact usage. If a model's total context window includes output, set the input limit below the total to leave room for the answer. The output value is a hard configured maximum; Eco/Balanced/Deep/Max work intensity may request less. Settings and Activity show the protocol, configured limits, effective output, and input/output usage.

Eco, Balanced, Deep, and Max map to provider/model reasoning controls only when support is known. A separate persisted **Reasoning (brain)** selector (Auto/Off/Low/High/Max) overrides the native reasoning effort, thinking budget, or thinking level where supported, with an honest budget-only fallback note where it is not; intensity still controls token, tool, time, and verification budgets. Unknown or unsupported models receive budget fallback only; unsupported reasoning fields are never sent. Deep and Max warn about extra time and cost.

## Privacy and security

- Workspace data is stored locally by default.
- API keys, MCP authorization headers, and license status are stored in the local browser/app profile and excluded from exports and imports. Only a masked license key is stored; the full key is never saved. Secret-like files are excluded and known inline secret patterns in exported code are redacted.
- Anyone with access to the unlocked device profile may be able to read stored keys. Use restricted keys.
- Public provider and MCP URLs must use HTTPS. Plain HTTP is accepted only for localhost or private-network addresses. Provider responses are size-capped while streaming, with an idle timeout and cancellation that preserves partial answers.
- Stored, imported, provider, and MCP data is validated and rendered without HTML injection.
- In-flight AI, MCP, workflow, and media jobs can be cancelled. Closing the app aborts active work and clears timers and object URLs.
- Electron uses context isolation, sandboxing, disabled Node integration, navigation restrictions, and child-process cleanup.

## Optimization and lifecycle

AgentForge has no runtime framework or CDN dependency. Search input is debounced, large lists are paginated, storage writes are debounced, activity and history are capped, and there is no background polling. Only one chat/workflow/MCP run and one media job run at a time, preventing duplicate work and orphaned tasks.

Menus, panels, view transitions, loading, success, and error feedback are animated with compositor-friendly transform/opacity motion: direction-aware view entrances with staggered cards, animated modal/drawer/toast/guide exits, loading spinners, a streaming caret, and progress shimmer. In-place updates stay still so lists never flash while typing or streaming. **Settings → Motion and animation** offers System, Full, or Reduced; reduced motion is always respected. See `docs/ANIMATION_PERFORMANCE.md` for the audit and measurements.

## Development

Run the automated tests:

```bash
node --test tests/*.test.mjs
```

## Run engine: permissions, branching, compaction, and child agents

- **Ordered permission rules:** Plan, Ask, Auto / Safe, and Full Access remain presets. Settings → Permissions & workspace adds ordered allow / ask / deny rules by action and resource pattern; the last matching rule wins. Deny rules and secret-looking resources beat Full Access. A secret is opened only by an exact-path explicit allow, never by a broad pattern. Paths outside configured workspace roots require an external-directory decision. Approval dialogs show action, resource, reason, risk, permission mode, and idempotency key, with Reject and Once; Always this session is offered only for non-secret actions. A broad read rule or saved session approval cannot authorize a multi-action, MCP, network, edit, shell, connection, or control tool unless it covers every extracted action, and secret-like arguments always require one-time approval. Session approvals are never saved to disk.
- **Loop guard and tool output:** Repeated identical tool calls pause the run and ask whether to continue or stop. Tool output sent to the model is head/tail truncated with a visible marker; the full redacted output is bounded and viewable in Activity → Tool outputs.
- **Branch and staged revert:** Use Branch from here on a message or Branch chat to fork without changing the original. Undo from here stages a revert, restores the prompt to the composer, lists affected Code Studio paths, and lets Redo cancel it; sending a new message commits the revert.
- **Context compaction:** Auto-compaction fires at 80% of the effective budget (input limit minus capped output, tool-round and safety reserves), targets about 40% of the limit afterwards (summary budget = target minus kept tail), and is skipped when the projected saving is under 25% unless the 95% hard ceiling is crossed — this hysteresis prevents compaction thrash. AgentForge compacts older history into a labeled summary checkpoint, preserves the recent tail, prunes bulky old tool outputs, and keeps the original as a before-compaction branch with Undo compaction. The footer percent is uncapped (it can exceed 100%) and every displayed estimate uses one shared estimator. A provider context-overflow rejection earns one compact-and-retry attempt. Summaries are lossy and are labeled as summaries, not original text.
- **Child agents:** Launch a configured child agent from Chat, in the background or foreground. Depth is capped in Settings (1–4), parent deny rules always win, reports return to the parent conversation and Activity, and cancel/reset/quit aborts child work and cleans timers, listeners, controllers, and MCP clients.
- **Slash commands:** Prompt library entries can have a command slug. Type `/slug arguments` in Chat; `$ARGUMENTS`, `$1`, `$2`, and later positions expand as plain text. Templates never execute shell commands or inject shell syntax.
- **Layered configuration and diagnostics:** Effective configuration resolves global settings, Code Studio project overrides, agent rules, and transient session overrides; permission rules and workspace roots append across layers. Code Studio → Search & Tools summarizes project diagnostics by severity and file.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## GitHub and Cloudflare connections

Open **System → Connections**. AgentForge has its own secure connection flow and never extracts or reuses a credential from another app. For GitHub, the expected account defaults to **ARJ-CODEX**; use a fine-grained token limited to selected repositories or your own GitHub App/OAuth client ID with device flow. **Test public access** safely checks a public repository without any credential and does not prove private access. For Cloudflare, use a scoped API token (never the Global API Key) or your own OAuth client with authorization code + PKCE.

Enter tokens only in the password field, never in chat. Session-only storage is the default; persistent storage keeps the credential in this browser/app profile until Disconnect. Credentials are kept in a separate local store and excluded from workspace backups, chat exports, and audit logs. Disconnect removes the local credential; revoke it at the provider to invalidate it everywhere. Connection tools run only after successful verification. Cloudflare OAuth requires the returned state (paste the full callback URL or code + state), expires after 10 minutes, and is one-time. Delete all local data also clears connection credentials/audit, pending OAuth, browser history/bookmarks/audit, layout, drafts, and corrupt-state backups.

Read access is enabled by default. Write, deploy, and destructive access must be enabled in the connection policy and still require approval for every agent tool call, including in Full Access mode. GitHub tools cover account, repositories, issues, pull requests/reviews, Actions runs/workflows/dispatch/rerun/cancel, and releases. Cloudflare tools cover token/account verification, zones, DNS, Pages projects/deployments/logs/retry/rollback/delete, Workers scripts/deployments/deploy/delete, and Workers tail sessions. Rate-limit, permission, account-mismatch, and provider errors are shown honestly; responses are size-capped and secrets are redacted.

## License

Proprietary A.R.J License. All rights reserved. See `LICENSE`.

A.R.J

**Topics:** `ai-agent`, `mcp`, `coding-agent`, `prompt-library`, `local-ai`, `ollama`, `android`, `windows`, `linux`, `productivity`
