# Changelog

## Unreleased

### Animation and performance audit

- Direction-aware animated view transitions on navigation (staggered first screenful), animated exits for modal/drawer/toast/guide, success/error toast icons, loading spinners, streaming caret, progress shimmer, and a sliding nav indicator. All animation uses transform/opacity only; in-place re-renders stay still.
- New **Settings → Motion and animation** preference (System/Full/Reduced), honored by CSS and JavaScript; reduced motion always wins.
- Performance: streaming DOM writes coalesced per frame, navigation built once, code-editor gutter/status no longer split the document per keystroke, syntax preview capped and refreshed in idle time, `content-visibility` on long lists, no backdrop blur on touch devices, debounced composer draft writes.
- Fixed the mobile drawer backdrop covering the sidebar and blocking menu taps. Service worker cache bumped to `agentforge-v6`. Audit and measurements: `docs/ANIMATION_PERFORMANCE.md`; screenshots `docs/screenshot-motion-*.png`.

### Pro / Support

- Added a clear **Pro / Support** page (main menu and Settings entry point): Free includes every current feature, planned Pro extras are listed as entitlements only, and nothing is sold or charged in this build.
- Added entitlement/feature-flag architecture in `core.js` (`FEATURE_CATALOG`, `hasEntitlement`, `entitlementsFor`, `planStatus`) and empty `SUPPORT_CONFIG` placeholders for sponsor URL, crypto checkout, wallets, and license verification. Sponsor/crypto buttons stay disabled; no wallet, checkout, or payment flow is invented.
- Added license-key activation UI with local format/checksum validation (`AF-PRO-XXXX-XXXX-XXXX-XXXX`), masked-only storage, pending-verification state, and removal. A format check never unlocks Pro; only a future verified license can. License status is excluded from backup export/import and cleared by delete-all.
- Service worker cache bumped to `agentforge-v5`. Tests: 58 automated tests (6 new) run 3 times, plus an 18-check real-Chromium run at desktop 1440x1000 and mobile 390x844 covering plan status, invalid/valid-format keys, masked storage, key removal, Settings entry, guide, drawer, overflow, and zero console errors. Screenshots: `docs/screenshot-support-desktop.png`, `docs/screenshot-support-license.png`, `docs/screenshot-support-mobile.png`.

### Streaming, tool calling, and media storage re-check

- Chat now streams real provider responses: server-sent events for OpenAI-compatible providers and NDJSON for Ollama, with incremental parsers that tolerate split chunks and malformed events. Cancelling or an interruption keeps the partial response, clearly marked, instead of discarding it.
- Real model tool-calling loop in chat (up to 6 rounds): built-in calculator, date/time, text transform, memory/knowledge search, save-memory, and create-task tools, plus tools from enabled MCP servers. Every call shows its arguments and runs only after explicit approval; declining returns a refusal result so the model can continue. Tools used are listed under the reply. Providers that reject tool definitions or streaming (HTTP 400/404/422) are retried without them, with the fallback shown in the status line.
- Provider streaming enforces a 5 MB response cap and a content cap while reading, uses an idle timeout that resets per chunk instead of killing long answers, and cancels the reader on abort.
- Generated media bytes moved from localStorage to IndexedDB. Local state keeps metadata plus a stored flag; existing data-URL media migrates automatically, gallery media rehydrates after reload, deletes and delete-all/import keep IndexedDB in sync, and backups hydrate and include the media. One 8 MB asset can no longer exhaust the local-storage quota and break every workspace save.
- Android: cleartext and mixed content are now enabled so LAN Ollama/MCP over HTTP can actually connect; the app still rejects plain HTTP to public hosts. Previously both were disabled, which silently broke private-network HTTP providers on Android.
- Secret redaction expanded: Anthropic/GitLab/Hugging Face/DigitalOcean token shapes, environment-style assignments (`OPENAI_API_KEY=...`), camelCase JSON keys (`"apiKey": ...`), `x-api-key`/cookie headers, `Authorization: Token`, and credentials in any URL scheme. Secret paths now include `.aws/`, `.ssh/`, `.gnupg/`, `.kube/`, kubeconfig, `.docker/config.json`, Terraform state, and wallet files.
- Command risk scoring expanded and hardened against quote/backslash obfuscation (`r''m -rf /`): `find -delete`, `iex`, decode-and-execute pipes, `certutil`/`bitsadmin` downloads, `terraform destroy`, `kubectl delete`, `docker system prune`, SQL `DROP`/`TRUNCATE`, registry/service/user tampering, and raw-device writes.
- Service worker cache bumped to `agentforge-v4`. Core bundle budget raised to 330 KB (about 80 KB gzipped) for the streaming, tool-loop, and IndexedDB code.
- Tests: 52 automated tests (5 new) plus a 39-check real-Chromium run covering desktop 1440x1000 and mobile 390x844, tool approval/decline, cancel-keeps-partial, IndexedDB media across reload, hostile stored data, offline service worker, overflow on every view, drawer, guide, and zero console errors.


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
