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
