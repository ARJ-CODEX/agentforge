# Changelog

Official downloads: https://github.com/ARJ-CODEX/agentforge/releases

## 1.1.1 — 2026-12-17

- Windows/desktop hardening (MiniMax desktop lessons): process-tree cleanup now escalates correctly (the old SIGKILL escalation was dead code), orphaned grandchildren of exited dev servers are reaped, control helpers tree-kill on timeout, the window clamps to the work area at 150-200% DPI scaling, and dev-server folders accept long/non-ASCII paths while Windows system folders stay blocked. Windows ZIP remains unsigned with no installer/auto-updater; rollback is keeping the previous unzipped folder. Not yet run on a real Windows host.
- Back law: Android hardware Back now goes through the in-page back logic (dirty dialogs and Code Studio drafts ask before discarding) and asks Stay/Exit on the main screen instead of leaving silently. Desktop window close asks Stay/Exit too, warning when an agent run is active or drafts are unsaved; only the confirmed Exit closes the window.

## Unreleased
- Re-review 4 fixes: rule normalization never slices away a deny/ask placed after many allows (app wrapper and core scan the full list; allows are dropped first); secret-like MCP arguments keep the secret flag through the app wrapper, get a one-time approval nonce so redacted secrets cannot collide, and the argument digest covers the full argument set; pending tool approvals are now published to the paired companion phone and a phone decision resolves them once (secret approvals stay desktop-only); starting the companion bridge in LAN mode requires native main-process approval. App permission wrapper extracted to the permission runtime with behavioral tests; golden vectors expanded with >100-rule, parent-deny, and secret-ledger cases. Service worker cache v26.

- MiniMax re-review 3 fixes: bridge CORS is allowlist-only (no wildcard) and every bridge IPC channel verifies the renderer frame; SSRF URL policy blocks private/reserved/metadata hosts in public mode including mapped IPv6 and trailing-dot forms; fetch redirects are re-validated and cross-origin credentials stripped; saved session approvals are exact literals (never globs) and MCP approvals bind server plus argument digest; child agents inherit parent ask/deny rules and permission-mode cap; malformed deny rules fail closed and truncation never drops denies; delete-all cleanup steps are isolated so one failure cannot skip secret/browser/control/ports cleanup; gateway tokens are always native-generated and auto-hide after 30 seconds or on blur/hide; annotation notes use strong redaction and PNG text/EXIF metadata is stripped. Permission and fetch runtimes were extracted for behavioral contract tests; golden vectors expanded to 29 permission, 12 URL, and 4 child cases. Service worker cache v25.

- MiniMax re-review fixes: saved session approvals must cover every extracted action (no MCP piggyback on a read approval); Ports dev-server, LAN/public gateway, and SSH actions require native main-process approval and ignore renderer approval flags; annotation observer cleanup, Ports search/event handling, and skill deny policy hardening; behavioral golden-vector tests.

- Security hardening after supplementary review: fixed provider quota handling in shared fetch paths; closed broad `read *` multi-action bypass; secret-like arguments require one-time approval; deep export/import redaction; fail-closed permission/control status; agent navigate/inspect approval in Auto/Full; verified-connection gating; strict numeric IDs; Cloudflare OAuth state/expiry/one-time validation; disconnect/reset storage verification; delete-all now clears connection/OAuth/browser/layout/draft/corrupt-state data. Added `tests/security-regressions.test.mjs`. Follow-up audit fixes: native main-process control approval (renderer flags ignored), queued-action session-generation invalidation, visible agent tabs, sensitive popup/redirect handling, file-read/window/file-list approval, indicator/shortcut fail-closed setup, shell glob/quote and environment-dump protection, connection deny-rule precedence, malformed-deny fail-closed handling, and expanded redaction.

## 1.1.0 — 2026-12-16

- Final consolidation pass: reconciled navigation, side browser, layout resizing, annotation, control, connections, ports, run engine, fourteen skills, and composer colors into one verified build. Full suite 194/194 in three runs; Chromium 21/21 across desktop, mobile, and 320px large-font with zero console errors and 16.7 ms median frame. Fixed guide section numbering and sidebar collapse-button text overlap; service worker cache v21.

- Made the top FORGE wordmark vivid glossy shiny red with a reflective highlight gradient and soft red glow, while "Agent" stays glossy gold; the FORGE subtitle matches, light theme uses a deeper red for contrast, and small screens shrink the wordmark so it never overflows.

- Added smooth draggable desktop layout resizing: narrower 440px default browser panel, glowing hover handles for sidebar and browser panel, mouse/touch drag with pointer capture and per-frame updates, animated snap points, min/max limits, double-click reset, collapse/expand rails, keyboard separator controls, and persisted widths. Mobile drawer and full-screen browser sheet are unchanged.

- Expanded the Skills catalog from eight to fourteen exclusive first-party A.R.J skills, adding ARJO and FORGE App Development, Web App Heavy Testing, App Icon Framing, Capacitor Android Development, Desktop App Development, and MCP Client Development. The new skills are sanitized general A.R.J rules and methods only, with permission review, install/update/uninstall, and global/per-agent activation like every first-party skill.

- Added visible System Ports for Windows/Linux desktop: listening-port discovery, exposure filters, side-browser open, localhost health checks, approved allowlisted dev servers with logs, localhost forwarding, authenticated LAN/public HTTP gateway with token/expiry/rate-limit/audit/revoke, SSH tunnels with remote-localhost binding, and a kill switch with complete process/socket/timer cleanup. Web/Android show honest desktop-required limits.

- Added dedicated GitHub and Cloudflare Connections: secure token/OAuth setup inside AgentForge, expected GitHub account ARJ-CODEX with anonymous public-repository test, scoped read/write/deploy/destructive policy, approval for every write/deploy/delete, audit log, rate-limit/error handling, disconnect/revoke guidance, and agent tools for repositories/issues/PRs/Actions/releases plus zones/DNS/Pages/Workers/deployments/logs. Credentials use a separate session-by-default store and are excluded from backups/exports.

- Added the integrated run engine: ordered allow/ask/deny permission rules with secret hard-deny and external-directory guard, Once/Always-this-session approvals, loop guard, bounded head/tail tool output with full redacted session records, conversation branching and staged revert, context compaction with preserved original branch and one overflow retry, depth-capped child agents with parent-deny intersection, layered global/project/agent/session configuration, slash-command prompt templates without shell injection, and Code Studio diagnostics summary. Cancel, reset, page hide, and quit clean up child/compaction/approval/provider/MCP work with no zombie timers, listeners, controllers, or clients.

- Added safe browser & computer control for Windows/Linux desktop: opt-in session, Plan/Ask/Auto/Full permissions, sensitive-action approval, visible indicator, emergency stop, scoped files, redacted audit, rate limits, and honest OS limits.

- Added visual annotation for browser pages and images: arrow, box, circle, pen, numbered markers, text notes, undo/redo/clear, annotated PNG export, and Attach to chat with structured normalized/pixel coordinates and element context. Desktop captures the isolated browser view; web/Android asks for a screenshot because cross-origin iframes cannot be captured safely.

- Added a secure side browser panel with tabs, address/search, navigation controls, bookmarks/history, agent approval/audit, isolated desktop WebContentsViews, blocked downloads/permissions, sandboxed web/Android iframe fallback, and complete close/quit cleanup.

- Redesigned navigation into a calm **Work / Library / System** accordion: chats and folders stay visible in Work, every other item opens its own dedicated section with a group breadcrumb, animated group/view transitions, mobile drawer Close control, and readable no-overflow labels.

- Added chat text box colors: glossy red by default, plus gray, black, and white, selectable from quick swatches beside Send or **Settings → Text box color**, persisted locally with readable contrast and reduced-motion support.

- Added a prominent Download section near the top of the README and guide with version 1.1.0, honest platform availability, official GitHub Releases link, install steps, checksum guidance, signing status, and changelog link.

### Protocols, token limits, folders, attachments, companion, and usage bars

- Added exactly six API protocol options: OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Generative AI, OpenAI Compatible, and Ollama, with protocol-specific streaming, tools, usage, cancellation, errors, discovery, and input/output token enforcement.
- Added user-configurable input context token limit and maximum output tokens per provider/model with presets/custom shorthand, validation, truncation warnings, effective-output display, and input/output usage by protocol. No temperature/Top-P UI was added.
- Added prominent New Chat, conversation folders/projects, pin/unpin, archive/unarchive, search, move, rename folder/chat, and single/folder/all chat export/import JSON/Markdown with preview, Merge, Replace, Undo, hostile validation, and no secrets.
- Added robust attachments by picker/camera/drag-drop/paste for images, PDF, text, Markdown, CSV, JSON, code, and safe ZIP with previews, bounded extraction, OCR/vision routing only when supported, secret/binary/hostile validation, and context accounting.
- Made Windows/Linux desktop the primary full app focus and Android/phone a companion controller with opt-in local/LAN bridge, pairing code, desktop approval, scoped token, pause/revoke, status/agents/tasks/approvals, and phone-to-desktop file/photo sending. No cloud relay or fake remote connection.
- Service worker cache bumped to `agentforge-v8`.
- Added animated context usage bar and daily/weekly/monthly provider/model usage/limit bars with user limits, local-ledger labels, provider-header quota capture when officially exposed, reset times, alerts, and unknown-limit honesty.


- Added an opt-in contributor-credit policy for verified bug reporters, with consent, privacy, and anti-spam safeguards.
### Gemini live verification

- Verified the Gemini provider live against the official API: model discovery, chat, streaming, tool calling with continuation, cancellation, thinking-level effort, exact usage, and classified 404 errors.
- Fixed Gemini 3 tool continuations failing with HTTP 400 by preserving each function call `thoughtSignature` through parsing, streaming, history, and request rebuild.
- Suggested Gemini model is now `gemini-3.5-flash-lite`; older Flash-Lite models can be retired for new accounts while still appearing in discovery.

### Skills, providers, work intensity, and Linux

- Added a complete Skills section: eight exclusive first-party A.R.J skills, catalog search/category/source filters, permission review, install/update/uninstall, global and per-agent activation, import/export, and external/community skills that remain declarative-only with source/license labels and mandatory tool approval.
- Integrated 17 provider presets with adapter-aware requests, streaming, tool calling, model discovery where supported, classified errors/rate limits, cancellation, and honest setup-required states.
- Added Eco, Balanced, Deep, and Max work-intensity modes. Native reasoning/thinking parameters are sent only for known supported provider/model pairs; otherwise token, tool, time, parallel-tool, and verification budgets provide the fallback. Deep/Max show cost/time warnings.
- Added Linux x64 AppImage, `.deb`, and portable `.tar.gz` packaging with desktop entry/icon and a Linux CI workflow. Linux artifacts are unsigned.
- Typography and layout audit: minimum readable UI text, larger code-font floor, wrapping long labels, no horizontal overflow at phone/desktop/large-font sizes, and aligned Skills/provider controls.
- Service worker cache bumped to `agentforge-v7` and precaches `skills-data.js`.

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
