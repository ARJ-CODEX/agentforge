# Research Notes

Research was performed before finalizing the architecture. No third-party code or documentation text was copied into AgentForge.

## MCP Streamable HTTP

Sources:

- https://modelcontextprotocol.io/specification/draft/server/tools
- https://modelcontextprotocol.io/specification/2026-07-28/changelog
- https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/

Decisions:

- AgentForge implements the widely deployed session-based Streamable HTTP flow with `initialize`, `notifications/initialized`, `tools/list`, and `tools/call`.
- JSON and SSE responses are both accepted.
- `Mcp-Session-Id` is captured and returned when a server provides it.
- Newer stateless MCP revisions remove sessions and the initialize handshake. Compatibility with those servers is a documented limitation until that revision is broadly deployed by target servers.
- Local stdio servers are not launched from Android or the browser; they require a Streamable HTTP bridge.

## AI and media provider APIs

Sources:

- https://platform.openai.com/docs/models/gpt-5.1
- https://platform.openai.com/docs/models/chatgpt-image-latest
- https://platform.openai.com/docs/models/gpt-audio
- https://platform.openai.com/docs/models/sora-2-pro

Decisions:

- Text uses OpenAI-compatible `/chat/completions`.
- Image generation uses `/images/generations`.
- Speech generation uses `/audio/speech`.
- Video APIs vary by provider and may be asynchronous. AgentForge uses a configurable model with a `/videos/generations` endpoint returning a downloadable MP4 or WebM URL, and reports unsupported asynchronous shapes honestly.
- Ollama text chat uses its local `/api/chat` endpoint. Ollama image, video, and audio generation are marked unsupported in this app.

## Capacitor Android

Source:

- https://capacitorjs.com/docs/apis/app

Decisions:

- Android packaging uses Capacitor configuration and a generated Android project in CI.
- Browser history, visibility, and page-hide cleanup are implemented in the shared web core.
- Native back-button plugin wiring should be verified on a physical Android device after the generated project is created.
- Release signing requires the owner's stable keystore; CI builds a debug APK without invented secrets.

## Electron security and Windows packaging

Sources:

- https://az.electronjs.org/docs/latest/api/structures/web-preferences
- https://az.electronjs.org/docs/latest/tutorial/sandbox

Decisions:

- `contextIsolation` is enabled.
- `nodeIntegration` is disabled.
- Renderer sandboxing is enabled.
- Navigation and window opening are restricted.
- A single-instance lock prevents duplicate desktop processes.
- Tracked child processes are terminated during quit.
- Windows installer and portable builds are produced by electron-builder in GitHub Actions.
- Builds are unsigned without an owner-supplied certificate.

## PWA, accessibility, and performance

Decisions:

- The app uses a web app manifest, maskable icons, and a same-origin service worker cache.
- Controls use native buttons, labels, focus-visible states, 44-pixel touch targets, aria labels, live regions, Escape handling, and reduced-motion support.
- No framework, CDN, or polling is used.
- Search and storage writes are debounced; large lists are paginated; caches and histories are bounded.
- Remote content is rendered through text nodes, with a restrictive Content Security Policy.

## Code Studio research and decisions

Sources reviewed before implementation:

- Visual Studio Code and Monaco accessibility/keyboard guidance: command discovery, find/replace, outline, tab trapping concerns, and keyboard-first operation.
- Visual Studio Code AI edit review patterns: pending changes, inline/multi-file diffs, keep/undo per change, checkpoints, and explicit approval before commands.
- GitHub REST API repository contents and Git Trees documentation: recursive trees can be truncated, directory listings are capped, unauthenticated rate limits are low, and file-size limits require explicit caps.
- OWASP frontend/XSS guidance: render untrusted code and AI output as text, avoid HTML sinks and `eval`, and keep a restrictive Content Security Policy as defense in depth.
- Capacitor and Electron platform guidance: Android/browser sandboxes cannot launch arbitrary shell processes; desktop execution requires least-privilege IPC or an approved external tool boundary.

Decisions:

- AgentForge uses a dependency-free plain-text editor with line numbers, tabs, syntax preview, outline, search/replace, snippets, checkpoints, and keyboard shortcuts instead of bundling a large editor engine. This preserves offline use, bundle size, CSP, and Android/Windows consistency.
- AI changes are proposals only. They must pass through a bounded line diff and explicit Apply/Reject review; applying creates a checkpoint and an unsaved draft, never a silent save.
- GitHub import is public and read-only. It validates owner/repository/branch/path, excludes secret and binary paths, caps file/project sizes, reports truncated trees, and supports cancellation.
- ZIP export uses stored entries generated locally. ZIP import validates paths, entry counts, sizes, binary content, and secret paths; deflated entries use the platform `DecompressionStream` when available.
- The command planner explains and risk-scores commands but does not execute them in browser/Android. Execution is available only through a user-connected MCP server after explicit approval, with output stored in the project log.
- Secret-like files are excluded from AI context, project export, ZIP export, and full backup export. Likely inline secrets are redacted from AI context.
- Large projects are bounded and paginated in the explorer/search/diff views. Drafts autosave locally, while Save remains an explicit saved-version boundary so Back can ask only when unsaved drafts exist.

Known limitations:

- This is not a full language-server IDE: no semantic IntelliSense, debugger, integrated terminal, Git commit/push, or arbitrary local execution.
- Syntax highlighting is a safe preview tokenizer, not a complete parser for every language.
- GitHub import does not authenticate, so private repositories and high-volume imports are intentionally unsupported.
- Browser storage quotas limit total local project size; export JSON/ZIP backups for large work.
