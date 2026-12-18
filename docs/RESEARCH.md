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

## Shared web interface, accessibility, and performance

Decisions:

- The shared interface includes a web app manifest, maskable icons, and a same-origin service worker cache, implemented in source for HTTPS/localhost serving. No Web/PWA build is published as an official download; the official downloads are the native Android, Windows, and Linux builds.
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
- The command planner explains and risk-scores commands but does not execute them in browser/Android. On Windows/Linux desktop, the chat Terminal panel, the Code Studio command runner, and the agent `code_run_command` tool run one allowlisted test/build command at a time (no shell, native approval, read-only git only). Execution through a user-connected MCP server also requires explicit approval, with output stored in the project log.
- Secret-like files are excluded from AI context, project export, ZIP export, and full backup export. Likely inline secrets are redacted from AI context.
- Large projects are bounded and paginated in the explorer/search/diff views. Drafts autosave locally, while Save remains an explicit saved-version boundary so Back can ask only when unsaved drafts exist.

Known limitations:

- This is not a full language-server IDE: no semantic IntelliSense, debugger, full interactive (PTY) terminal, Git commit/push, or arbitrary local execution. Multi-file editing, per-file diff review, checkpoints, and batch undo are implemented.
- Syntax highlighting is a safe preview tokenizer, not a complete parser for every language.
- GitHub import does not authenticate, so private repositories and high-volume imports are intentionally unsupported.
- Browser storage quotas limit total local project size; export JSON/ZIP backups for large work.

## Deep bug-hunt pass research (2026-12-16)

Sources reviewed before changes; no third-party code or text was copied:

- MCP specification and security model: hosts must obtain user consent before tool calls and treat server tool descriptions as untrusted; Streamable HTTP replies may be JSON or SSE. Sources: https://modelcontextprotocol.io/specification/draft/server/tools and the search-reviewed summaries at https://aitanyan.com/wiki/concepts/mcp-in-practice/ . Decision: approval is mandatory and cannot be disabled; disabled servers are enforced; discovery follows `nextCursor` pagination with caps.
- PWA installability and service workers: manifest icons must declare real files/types/sizes, maskable icons need a safe zone, precache only the shell, and update activation should be deliberate. Sources reviewed: https://yeshbe.com/blog/shipping-an-installable-pwa-manifest-service-workers-updates and https://ghalumyan.dev/learn/pwa-service-workers . Decision: correct PNG manifest entries, small shell precache, navigation-only offline fallback, user-approved update activation.
- Browser storage and XSS: any script in the origin can read web storage, stored/imported/provider data is untrusted, and HTML sinks must be avoided. Source reviewed: https://cheatsheetseries.owasp.org/cheatsheets/Browser_Extension_Vulnerabilities_Cheat_Sheet.html . Decision: keep text-node rendering and CSP, expand secret redaction, reject script-bearing SVG data URLs, quarantine corrupt storage.
- Electron security checklist: context isolation, sandboxing, no Node integration, permission handling, and navigation/window limits. Source reviewed: https://baf9f2c8.electron-website.pages.dev/docs/latest/tutorial/security/ . Decision: deny all permission requests/checks and allow navigation only to the packaged entry page.
- WCAG 2.2 accessibility: modal focus containment and return, visible focus, and 44 px touch targets as the practical goal. Source reviewed: https://ui.codeatlas.com.br/docs/concepts/targets-and-focus/ . Decision: stacked modal focus management, drawer inert state, 44 px targets, progressbar semantics.
- Competitor patterns: Open WebUI and LibreChat combine multi-provider chat, agents, memory/knowledge, prompt libraries, and MCP, but require server deployment. Sources reviewed: https://deliberate.world/posts/openwebui-vs-librechat-i-ran-both-so-you-dont-have-to/ and https://stribog.com/blog/librechat-vs-open-webui-self-hosted-chat-frontend-local-models . Decision: keep AgentForge local-first and dependency-free; differentiate with Code Studio diff review, checkpoints, and honest provider capability states instead of simulating server features.

Decisions from this pass:

- A diff proposal is valid only for the project and exact base content it was generated from. Stale proposals are blocked, never merged silently.
- Import is a trust boundary with shape validation: a JSON file that is not an AgentForge backup is rejected before any data replacement.
- Response size limits must apply while streaming the body, inside the same timeout and cancellation scope as the request.
- Packaging must stage an explicit asset list. Copying a repository root into a mobile or desktop bundle leaks documentation/tests and bloats the artifact.

## Streaming, tool calling, and media storage decisions (re-check)

- OpenAI-compatible chat completions stream server-sent events; tool calls arrive as fragmented `delta.tool_calls` entries keyed by index, with argument JSON split across chunks. AgentForge merges fragments incrementally, bounds names/arguments, and only executes after explicit approval.
- Ollama `/api/chat` streams NDJSON lines and supports `tools` with `message.tool_calls` whose arguments are objects rather than JSON strings. Both shapes normalize into one internal tool-call form.
- Tool results return as `tool` role messages with the provider-issued call ID; a user decline returns a refusal result so the model can continue instead of failing the turn.
- IndexedDB is the correct store for generated media bytes in a local-first PWA/Capacitor/Electron shell: far larger quota than localStorage, asynchronous, and available on all three platforms. Metadata stays in the bounded workspace state.
- Capacitor Android requires `server.cleartext` and `android.allowMixedContent` for HTTP requests from the HTTPS app origin. Enabling them is safe only because AgentForge's URL policy restricts plain HTTP to localhost/private-network hosts; public endpoints must use HTTPS.

## Comparable coding agents, skills, providers, and effort controls

Research compared current coding-agent patterns generically. No competitor names, text, code, or assets were copied into AgentForge.

Findings adopted where feasible and original:

- Broad provider/model catalogs need adapter-aware requests, model discovery, capability labels, and honest setup-required states rather than one assumed endpoint shape.
- Effort/reasoning controls use incompatible vocabularies across APIs and models. AgentForge maps Eco, Balanced, Deep, and Max conservatively, sends native fields only for known supported pairs, and falls back to token/tool/time/parallel/verification budgets.
- Skills work best with progressive disclosure: catalog metadata first, full instructions only for relevant active skills, and summaries for the rest. The host app must still enforce permissions, declarative-only content, source/license labels, and approval.
- Granular permissions and explicit approval for tool calls are safer than blanket trust. Sessions, agents, prompts, memory, knowledge, tasks, MCP tools, and Code Studio remain preserved features.
- Distinct animated UI must stay smooth: transform/opacity motion, reduced-motion support, readable type, wrapping labels, and no overflow on small screens or large fonts.

## Authoritative sources and A.R.J agent pattern

Internal research uses official provider documentation, platform documentation, standards, and established software-engineering books and references for architecture, security, accessibility, performance, and testing. Sources are cited in internal research notes; implementation, wording, UI, and naming in AgentForge are original A.R.J work. No external code, text, design, or skill content is copied. Licenses and terms are checked before adopting any pattern, and unsupported capabilities are labeled honestly.

The A.R.J agent pattern is: preserve user data and existing features; research before building; capability-driven providers and effort; declarative permissioned skills; explicit approval for tools; clear recovery and checkpoints; cost/time transparency; readable no-overflow UI on mobile and desktop; heavy automated, browser, stress, and packaged-app tests; recorded lessons reused in later apps.
