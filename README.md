# AgentForge

![AgentForge icon](icon-192.png)


AgentForge is a private AI agent workspace by A.R.J for Android, Windows, web, and PWA use.

Owner: A.R.J · GitHub: https://github.com/ARJ-CODEX

It combines specialist agents, persistent memory, a local knowledge base, tasks, workflows, Code Studio, built-in tools, remote MCP tools, and a Create studio for image, video, audio, and written content generation.

## Features

- Multiple specialist agents with separate instructions and provider settings
- Demo / Connection Test provider, clearly labeled and never presented as real AI
- Complete prompt library with favorites, tags, categories, variables, templates, history, import, and export
- OpenAI-compatible API providers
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
- Clear menus, Back and Close controls, Escape handling, stacked dialogs that preserve underlying forms, and browser history navigation
- Dark and light themes, storage-size reporting in Settings, and an in-app update prompt when a new PWA version is ready
- Unsaved-change confirmation only when information could be lost
- Pro / Support page with a complete Free plan, planned Pro entitlements, license-key format/checksum validation with pending-verification state, and disabled sponsor/crypto placeholders (no checkout or wallet is configured or invented)
- No external JavaScript dependencies or CDN assets

## Code Studio

Code Studio is a local, dependency-free coding workspace. It supports Web, Node, Python, and blank templates; multi-file editing with autosaved drafts and explicit Save; syntax preview and outline; project search/replace; snippets; checkpoints; JSON and ZIP import/export; and read-only public GitHub repository import with size and secret-path limits.

AI coding uses the configured provider and selected context. Refactor, fix, and test results are proposals that must be reviewed in a diff before applying. A proposal is bound to its project and base file content; if the file changes after generation, applying is blocked so newer edits are not overwritten. Browser and Android never execute shell commands silently: the command planner risk-scores commands, and execution requires an explicitly approved MCP tool call on a connected server.

Code Studio does not claim to be a full language-server IDE. It has no debugger, integrated terminal, semantic IntelliSense, private GitHub import, or Git push.

## Create studio

Image generation uses an OpenAI-compatible `/images/generations` endpoint. Speech generation uses `/audio/speech`. Written content uses the configured text provider. Video generation uses a provider-compatible `/videos/generations` endpoint that returns a downloadable MP4 or WebM URL; provider-specific asynchronous polling APIs are not silently assumed.

The Demo / Connection Test provider creates clearly labeled local test media only: an SVG placeholder for image/video jobs, a short WAV test tone for audio, and a labeled content draft. It does not present placeholder output as AI-generated media.

Remote media URLs, MIME types, and sizes are validated before storage. Generated media is capped at 8 MB per asset, with bounded job and gallery history.

## MCP

AgentForge supports remote MCP servers over Streamable HTTP, including JSON and SSE responses, session headers, authorization headers, `initialize`, `tools/list`, and `tools/call`.

Desktop MCP servers that use local `stdio` cannot run directly inside Android or a browser sandbox. Those servers require a separate bridge that exposes them through Streamable HTTP.

## Pro and support

Open **Pro / Support** in the app. Free includes every feature available today and needs no account or license key. Planned Pro extras exist only as entitlement definitions; they are not available or sold yet.

License keys use the format `AF-PRO-XXXX-XXXX-XXXX-XXXX`. The app validates format and checksum locally and stores only a masked key as **pending verification**, because no license-verification service is configured in this build. A format check is not proof of purchase and never unlocks Pro by itself. Sponsor, crypto checkout, and wallet values in `SUPPORT_CONFIG` (`core.js`) are empty placeholders for A.R.J to fill with real published values; the corresponding buttons stay disabled until then. See `docs/PRO_SUPPORT.md` for the architecture.

Official GitHub: https://github.com/ARJ-CODEX

## Platforms

### Web and PWA

Serve the repository root with any static HTTPS server. The service worker precaches only the small app shell, enables offline use after the first successful load, and prompts before activating an update.

### Android

The `mobile` directory contains Capacitor configuration. A staging script copies only the web shell assets into `mobile/www` before sync, so documentation, tests, and repository files are not bundled into the APK. Cleartext traffic and mixed content are enabled only so local/private-network HTTP providers (for example LAN Ollama or MCP) can connect from Android; the app itself rejects plain HTTP to public hosts, so public providers must still use HTTPS. The GitHub Actions Android workflow creates and syncs the Android project, then builds a debug APK. A signed release APK requires the owner's stable keystore and repository secrets; no signing secret is included or invented.

### Windows

The `desktop` directory contains a secure Electron shell and electron-builder configuration for an NSIS installer and portable x64 executable. The GitHub Actions Windows workflow builds both on `windows-latest`.

Windows builds are unsigned unless the owner supplies a code-signing certificate through a secure release process. Unsigned executables may trigger operating-system warnings.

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

## License

Proprietary A.R.J License. All rights reserved. See `LICENSE`.

A.R.J

**Topics:** `ai-agent`, `mcp`, `coding-agent`, `prompt-library`, `local-ai`, `ollama`, `android`, `windows`, `pwa`, `productivity`
