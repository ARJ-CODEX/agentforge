# Changelog

## Unreleased

### Deep bug hunt and completion pass

- Fixed PWA manifest icon declarations (PNG files with correct types/sizes), Apple touch icon, favicon, and removed the 351 KB embedded-PNG SVG from the precache and startup path. Service worker now precaches only the app shell, caches only successful same-origin responses, falls back to the shell only for navigations, and prompts before activating updates.
- Fixed stacked dialogs destroying underlying forms: approval and unsaved-change choices now preserve the modal beneath them, including MCP tool results.
- Fixed duplicate IDs surviving normalization in most collections, running tasks/media jobs stuck after reload, and backup import accepting non-AgentForge JSON and replacing data with defaults.
- Provider, media, and GitHub response bodies are now read with streaming size caps inside the timeout/cancellation window instead of unbounded reads after headers.
- Code Studio: AI proposals are bound to project and base content and cannot overwrite newer edits or apply to another project; path traversal/absolute/drive/reserved paths are rejected; ZIP import verifies CRC and bounds and caps inflation; search rejects catastrophic regex; replace reports size-skipped files; checkpoint restore preserves secret files; GitHub import is concurrent, bounded, and asks before replacing an already-imported repository.
- Secret handling: expanded secret-path detection and redaction (Bearer/Basic, JWT, cloud and chat tokens, private keys, unquoted assignments, URL credentials); exports redact known inline code secrets; script-bearing SVG data URLs are rejected.
- MCP: approval is now always required, disabled servers are enforced, tool discovery paginates, tool schemas and arguments are bounded, concurrent requests are all aborted on close, and server error text is redacted.
- Lifecycle: delete-all and backup import cancel chat, media, and Code Studio work and invalidate stale async completions; corrupt stored data is quarantined instead of overwritten; back/forward-cache restore revives the app; download object URLs and timers are tracked and cleaned up; queued media jobs resume on load.
- Accessibility and experience: 44 px targets, drawer inert state and focus return, guide focus trap and formatted rendering, progressbar semantics, dark/light theme setting, storage-size reporting, and status updates that no longer destroy composer or Create form input.
- Packaging: desktop build now includes `guide.js`, restricts navigation to the packaged entry page, denies permissions, and resolves the app root in packaged and development layouts. Android staging copies only web shell assets into `mobile/www`; cleartext and mixed content are disabled.
- Calculator precedence and notation fixed (`-2^2 = -4`, exponent notation, thousands separators, percent versus modulo).


- Added Code Studio with local projects, templates, explorer, tabs, editor, syntax preview, outline, search/replace, snippets, checkpoints, and keyboard shortcuts.
- Added AI coding actions with secret-aware context, diff preview, Apply/Reject, undo/redo, and checkpoint recovery.
- Added safe text-file, JSON bundle, ZIP, and public GitHub repository import; JSON and ZIP export exclude secret-like files.
- Added command planning with risk scoring and explicit-approval MCP execution; browser/Android shell execution is not simulated.
- Added extensive Code Studio core, hostile-import, large-project, ZIP, GitHub-selection, diff, command-risk, and UI tests.

## 1.0.0

- Added specialist agents, conversations, memory, knowledge search, tasks, and workflows.
- Added Offline Demo, OpenAI-compatible, and Ollama providers.
- Added remote MCP Streamable HTTP client with approval, timeouts, and cancellation.
- Added complete prompt library with variables, templates, history, import, and export.
- Added Create studio for image, video, audio, and written content generation.
- Added media job queue, retry, gallery, preview/playback, metadata, and export.
- Added Android Capacitor configuration and GitHub Actions debug APK workflow.
- Added secure Windows Electron shell, installer/portable packaging, and GitHub Actions workflow.
- Added PWA manifest, offline service worker, complete icon set, and launcher framing checks.
- Added heavy automated tests for core logic, hostile data, MCP protocol behavior, cancellation, media validation, desktop security, and large-data stress.
