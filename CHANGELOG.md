# Changelog

Official downloads: https://github.com/ARJ-CODEX/agentforge/releases

## Unreleased

## 1.2.19 — 2026-12-27

- Removed the standalone author-credit text from the interface; the © A.R.J line under the A.R.J link icons remains. Service worker cache updated.

## 1.2.18 — 2026-12-26

- Added the A.R.J link icons (GitHub, A.R.J apps home, and coffee donate) in the menu/sidebar and fixed bottom footer where the layout allows, with the official donate page for voluntary support.

## 1.2.17 — 2026-12-19

- Final review round: empty Capacitor-generated Cordova placeholder files are documented as intentional no-plugin stubs (AgentForge uses no Cordova plugins), version truth synced across Android/desktop/mobile/docs, service worker cache v45.

## 1.2.17 — 2026-12-18

- Release/platform hardening: desktop `package.json` now declares the `dist:win`/`dist:linux` scripts and Electron/electron-builder devDependencies the CI workflows already invoked, with signing-ready Windows config (`signAndEditExecutable`, SHA-256) that signs only when a real certificate is supplied via CI secrets; builds remain unsigned until then. CI for Windows/Linux/Android generates `SHA256SUMS` and `BUILD-INFO.txt` (Linux also emits `SHA256SUMS.asc` only if a real GPG key secret is configured); tests remain the pre-build gate. Android `versionName`/`versionCode` synced to 1.2.17/1217, the desktop bridge snapshot version now reads from `package.json` instead of a stale literal, and `docs/RELEASE_POLICY.md` documents the gate.
- Security fixes: code-runner path arguments can no longer escape the workspace through a symlinked parent (existing or not), publish/config/account subcommands and plugin loading are blocked, secret segments such as `.git`, `.envrc`, `.npmrc`, `id_ecdsa`, and `cert.p12` are refused in the runner and scoped control paths, the child environment strips relative `PATH` entries plus `COMSPEC`/`PATHEXT`, disabling control (or downgrading to Plan) kills in-flight helper processes, and the companion bridge rejects unknown approval ids and refuses approval-decision replay.
- Rust shadow core (phase 1): `rust/` is a dependency-free Rust crate compiled to `rust-core.wasm` and loaded through `rust-core.js`, mirroring the pure permission, secret-resource, redaction, digest, and command-risk functions from `core.js`. JavaScript remains authoritative: the Rust core runs in shadow mode only, reports mismatches without changing any decision, and every loader entry point falls back to the JavaScript result when the module or an input cannot cross the boundary safely. It is not wired into the live permission path, the desktop package, or the Android companion. See `docs/RUST_CORE.md` for parity evidence and measured performance.
- Documentation: `docs/SECURITY.md`, `docs/CONTROL.md`, `docs/RESEARCH.md`, `docs/RELEASE_POLICY.md`, and `docs/RUST_CORE.md` updated for the security model, control limits, release gate, checksum/signing policy, and Rust shadow core.
- Tests: `tests/platform-release.test.mjs` (real-process emergency stop and code-runner cancel-all, bridge disconnect/token-expiry/malformed-request errors, workspace symlink-escape and write/read-back, Windows-path simulation, Android manifest/version sync, CI checksum/signing readiness, and `SHA256SUMS` verification), `tests/security-56-audit.test.mjs`, and `tests/rust-core.test.mjs` (golden vectors, targeted audit corpora, and deterministic differential fuzz against the JavaScript oracle). Service worker cache v44.

## 1.2.15 — 2026-12-18

- CSP fix from the Kimi review of 1.2.13: `frame-ancestors 'none'` was inside the `<meta>` CSP in `index.html`, where browsers ignore it. It is now delivered as a real HTTP response header (`Content-Security-Policy: frame-ancestors 'none'`, plus `X-Frame-Options: DENY`) on companion-bridge responses, and the desktop default session injects the same header for any HTTP(S) main-frame load. The rest of the meta CSP is unchanged; browser-panel views (separate partition) are unaffected.
- Tests: `tests/kimi-1215-csp.test.mjs` (meta directive removed with neighbors intact, live bridge header check, session-hook merge/no-op cases). Service worker cache v43.

## 1.2.14 — 2026-12-18

- Security fixes from the Qwen re-review of 1.2.13 (verified locally before fixing): bundled short flags (`python -mhttp.server`, `ruby -r<path>`, `make -C..`) blocked/validated; `npm --prefix . exec` refused; Ports dev servers check secret tokens and path arguments, fail closed with no workspace roots, and read project roots from `state.codeProjects`; `python -m http.server` binds loopback by default with `-b`/`-h`/`-a` host guards; git patch bypasses (`--format=%B`, `-U`, `--word-diff`, `-O`) blocked; fetch redirects strip custom credential headers cross-origin and refuse HTTPS downgrades; empty workspace roots fail closed in Full Access; `dotnet add`/`tool`, `bundle exec console`, and `yarn`/`pnpm node -e` blocked; child environment strips tool-home/hook variables.
- Tests: `tests/qwen-1214-security.test.mjs` behavioral coverage for each fix plus neighboring allowed commands. Service worker cache v42.

## 1.2.13 — 2026-12-18

- Security fixes from the MiniMax re-review of 1.2.12 (verified locally before fixing): `ruby -S/-r` PATH-search/require escapes blocked; `python -m` limited to pytest/unittest in the code runner (pip/http.server/zipfile refused; http.server stays available as a loopback dev server); path-bearing arguments (`npm --prefix`, `make -f`, `go -C`, `cargo --manifest-path`, `dotnet build <path>`, absolute script paths, `../` escapes) must stay inside the configured workspace roots; child environment strips `MAKEFLAGS`/`MAKEFILES`/`PIP_*` and forces `CI=true`; dev-server `--host`/`-H`/`--bind` must be loopback (bare `--host` refused); PortManager enforces the configured workspace roots passed from the Ports panel.
- Tests: `tests/minimax-1213-security.test.mjs` behavioral coverage for each fix plus neighboring allowed commands. Service worker cache v41.

## 1.2.12 — 2026-12-18

- Composer auto-grow: the message box now expands line by line as you type (including a restored multi-line draft) so the whole draft stays visible, like the reference screenshot. It is capped at min(220px, 38dvh) on phones and min(240px, 42dvh) on desktop; past the cap the text scrolls inside the box. It shrinks back when cleared or after sending, and refits on window/visual-viewport resize (rotation, on-screen keyboard). Arabic/Persian RTL typing is unchanged.
- Tests: `tests/composer-grow-1212.test.mjs`, real-Chromium `tests/e2e/composer-grow.mjs` 10/10 at 390x844 (52px → 144px for 5 Persian lines, scrollHeight = clientHeight, no internal scroll; 30-line draft capped at 220px with internal scroll; cleared back to 52px; composer on screen; horizontal overflow zero), screenshot `docs/screenshot-composer-grow-1212.png`. Service worker cache v40. Not published; not run on real Windows/phone.

## 1.2.11 — 2026-12-18

- RTL chat text: Arabic/Persian/Hebrew typing in the composer now flips right-to-left automatically (`dir=auto`), and user/assistant messages, streaming partial replies, thinking text, and compaction summaries align to their own start edge with correct punctuation placement. English text is unchanged (left-to-right). Meta labels and message actions stay LTR.
- Tests: `tests/rtl-1211.test.mjs`; real-Chromium check at 390x844 typing Arabic (composer computed direction `rtl`, bubble right-aligned, final period on the correct side, English demo reply unchanged, horizontal overflow zero), screenshots `docs/screenshot-rtl-arabic-1211.png` and `docs/screenshot-rtl-arabic-sent-1211.png`. Service worker cache v39. Not published; not run on real Windows/phone.

## 1.2.10 — 2026-12-18

- No-loss chats and long-term memory: every successful save is read-back verified and mirrored to IndexedDB (separate quota); if local storage is cleared, corrupted, or older than the mirror, boot union-merges the mirror back instead of starting empty. Another tab/window saving now union-merges its chats/memories/folders into this copy (newer item wins) instead of being clobbered by the next save here, with tombstones so deleted chats/memories stay deleted. A streaming reply is checkpointed into the conversation as it grows (hidden in render, excluded from provider context); closing or crashing mid-reply keeps the partial answer, marked interrupted on next load. Duplicate memories are refused (agent tool and manual editor), memories carry `updatedAt`, and persistent storage is requested from the browser.
- MiniMax design fixes: mobile composer is one compact footer row (measured 127px at 390x844, was ~192px) with attach/camera overlaid on the message box, safe-area padding, fixed Send width (88px mobile, 96px desktop, min 88 / max 120), 44px pills, clearer button/pill contrast (borders #6B6B78 / gold #8A7A45, header icon buttons on #2A2A33 with 20px glyphs), short context percent on mobile.
- Mobile smoothness: all backdrop blur removed, every keyframe animates transform/opacity only (audited by test, no layout transitions), long chats use `content-visibility`, drawers are composited with `will-change: transform` (removed under reduced motion).
- Tests: `tests/persistence-design-1210.test.mjs` (merge/tombstone/recovery behavioral + CSS audit), real-Chromium e2e 9/9 (seeded chat+memory, streaming partial recovered as interrupted, mirror written, full recovery after localStorage wipe, mobile composer 127px / Send 88px / single footer row / overflow zero / no backdrop blur), screenshot `docs/screenshot-persistence-design-1210.png`. Service worker cache v38. Not published; not run on real Windows/phone.

## 1.2.9 — 2026-12-18

- Tidy chat: thinking and compaction are collapsible. While a reasoning model thinks, only the animated "Thinking" row shows; the reasoning text stays hidden until tapped (open state is kept during the run and streaming updates the hidden text in place). The compaction summary likewise stays collapsed behind a one-line "Context compaction · N summarised — Show summary" row and only appears when tapped; opened summaries stay open across re-renders.
- Tests: `tests/collapsible-129.test.mjs`, real-Chromium check with a fake reasoning-stream provider (compaction body hidden → tap → visible; thinking tail hidden → tap → visible; horizontal overflow zero), screenshots `docs/screenshot-collapsible-129.png` and `docs/screenshot-thinking-collapsible-129.png`. Service worker cache v37. Not published; not run on real Windows/phone.

## 1.2.8 — 2026-12-18

- Compaction fix (MiniMax review of 1.2.7, 6/10): auto-compaction now uses an **effective budget** — input limit minus output reserve (capped at 25% of the limit), tool-round reserve (5%, capped 4,096) and safety reserve (5%). Soft warning at 70% of the effective budget, auto-compact at 80%, hard ceiling at 95%. Compaction **targets about 40% of the limit** (summary budget = target minus kept tail and checkpoint wrapper, instead of the old half-window summary cap that refilled tiny windows to ~79%), leaving a wide hysteresis gap so the next message cannot immediately re-trigger it. Auto-compaction is skipped when the projected saving is under 25% (unless the hard ceiling is crossed), preventing thrash; manual Compact always runs.
- Consistent numbers: one canonical token estimator now feeds the footer, run estimate, compaction banner and planner (fixes the 1,520 vs 1,560 disagreement), the footer percent is uncapped (can exceed 100%), and the threshold shown is the real effective-budget threshold in tokens (fixes the "threshold 921" vs 85% mismatch).
- Tests: `tests/compaction-128.test.mjs` (tiny 1,024-token window: effective budget 664, auto threshold 531, projected 410 = 40%, hysteresis and minimum-savings gate), real-Chromium tiny-limit check (footer 150% / 1,540 tokens everywhere → send → auto-compact 9 messages → 50% after the reply, branch preserved, overflow zero), screenshots `docs/screenshot-context-fill-128-before.png` and `docs/screenshot-context-fill-128.png`. Service worker cache v36. Not published; not run on real Windows/phone.

## 1.2.7 — 2026-12-17

- Auto per-model token limits on discovery/selection: choosing a discovered model sets Input context and Maximum output from the limits the endpoint reports (Gemini `inputTokenLimit`/`outputTokenLimit`, Anthropic `max_input_tokens`/`max_tokens`, OpenRouter `context_length` + `top_provider.max_completion_tokens`, Groq `context_window`/`max_completion_tokens`, Mistral `max_context_length`, vLLM `max_model_len`, Ollama context length). The model list shows reported limits; typing a discovered model name in the editor applies them too. Manual adjustment stays available any time, and unreported limits are never guessed or overwritten.
- Footer context indicator: the composer footer shows **Context % filled** (conversation + draft against the provider input limit, with a fill bar and level colors). At 85% or more, older messages auto-compact into a summary before the next send; the original is preserved as a branch and undo stays available. Keep-tail and summary size scale with the limit so tiny context windows also shrink.
- Tests: `tests/model-token-limits-127.test.mjs`, `tests/context-fill-127.test.mjs` (tiny 1,024-token limit behavioral), real-Chromium tiny-limit check (footer 100% → send → auto-compact 9 messages → 79%, branch preserved, overflow zero), screenshot `docs/screenshot-context-fill.png`. Service worker cache v35. Not published; not run on real Windows/phone.

## 1.2.6 — 2026-12-17

- New chat is now a small compose icon (✎, aria-label/title "New chat") in the top bar and menu — no "New Chat" text. The top chat header row (agent name + Chats/Panel/New Chat) is removed.
- Conversations are flat rows in the hamburger menu like other AI apps (archived last), each row with a 🗑 delete button usable on phone; delete also in Chat settings list. Everything chat-related lives in the menu on desktop and phone: Panel (Review/Context/Terminal), Chat settings (agent/folders/search/intensity/permission/skills), and active-chat tools (pin/rename/move/archive/branch/compact/export/delete/child agent). Nothing sits above the composer footer (More bar removed).
- Disposable chat (◷ Disposable in the menu): one-time chat, never persisted to local storage, deleted when you leave it.
- Qwen design fixes: composer text box is neutral by default (black, not error-red; color choice stays in Settings), mobile top bar never wraps (nowrap, icon buttons), model selector shows short labels (Demo / model name).
- Tests: `tests/chat-menu-126.test.mjs`; real-Chromium screenshots desktop/mobile, overflow checked. Service worker cache v34. Not published; not run on real Windows/phone.

## 1.2.5 — 2026-12-17

- Chat declutter redesign: one big central chat only (messages and footer composer in a centered 880px column, borderless panel, no clutter cards). The conversation list and the Review/Context/Terminal side panel are hidden drawers behind the Chats/Panel toggles at every width; the app sidebar is also a hidden drawer in chat view (menu button opens it).
- Duplicates removed in chat: single New Chat (topbar and conversation-panel copies hidden), redundant Back/title hidden, Guide float hidden, empty More bar hidden (chat tools + child agent live inside More when a conversation exists), icon-only attach/camera buttons with accessible labels, run estimate shown only as a warning, plan note/hint/color picker removed from the composer (color stays in Settings).
- Composer footer unchanged: message box, Model selector, Thinking selector, Send/Cancel. Translucent red thinking animation unchanged.
- Tests: `tests/chat-declutter-125.test.mjs`; real-Chromium screenshots desktop/mobile, horizontal overflow zero at 320/390/844x390/1440. Service worker cache v33. Not published; not run on real Windows/phone.

## 1.2.4 — 2026-12-17

- DeepSeek re-review fixes (7.2/10): nested package-manager exec can no longer launder blocked commands (`pnpm/yarn/bundle exec node -e`, `bundle exec sh -c`, path-qualified nested tools blocked; installed tools like `pnpm exec vitest` still work); install/add/update/ci commands that fetch and run remote code are blocked in the runner for every package manager (install dependencies yourself, then run tests/builds here), and Code Studio no longer suggests `npm install`.
- Script policy is now explicit and consistent: package scripts run only through the package manager (`npm/pnpm/yarn run/test`), the single auditable script path, and the native approval warns that a project script may itself invoke a shell; `node --run` stays blocked as a redundant alias.
- Runner active slot is held until process-tree cleanup settles, so a same-id run cannot start and `cancel()` cannot miss while grandchildren are still being killed.
- Reaping edges: EPERM counts as alive (not dead); exited-parent tree kills use a 5 s PID-reuse grace window on Windows and POSIX, starting at first observation when the exit timestamp is missing instead of orphaning grandchildren; stop reports `stop-timeout` when a process survives the deadline; SIGTERM/SIGINT await bounded cleanup before quitting.
- CSP: `frame-src` tightened to HTTPS plus loopback HTTP (desktop browser panel unaffected; plain-HTTP non-loopback pages no longer embed in web/Android) and `frame-ancestors 'none'` added. `connect-src` still allows HTTP for user-configured LAN providers/bridge.
- Behavioral tests added (`tests/deepseek-124.test.mjs`, real SIGTERM-ignoring processes); service worker cache v32. Windows ZIP unsigned, no installer; not run on real Windows/phone.

## 1.2.3 — 2026-12-17

- Chat layout redesign: the chat page is now big and full-width/full-height (no 1180px cap), messages scroll in their own area with wide assistant replies, and the composer is a footer bar pinned at the bottom of the chat panel.
- Right side panel with **Review / Context / Terminal** tabs beside the central chat (drawer via the Panel button on smaller screens): Review shows conversation state and last reply with branch/compact/export; Context shows context usage (moved out of the chat column), agent/provider/model/intensity/thinking plan/skills; Terminal assesses one allowlisted command and runs it on desktop with native approval (honest refusal on browser/Android).
- The composer footer holds the message box, a **Model** selector (provider · model for the active agent), the **Thinking** mode selector (Auto/Off/Low/High/Max, moved out of the side panel, with its honest per-provider note), and Send/Cancel. Changing model or thinking preserves the typed draft.
- DeepSeek self-review fixes (6.5/10): corrupt-state quarantine verified by read-back with shrinking retries and a loud failure toast; exit asks again when save fails; media sync no longer clear-then-restores (IDB-only assets survive); `node --run` blocked; git history patch output (`log -p`, whole-commit `show`, bare `diff`) blocked so committed secrets cannot print; Windows taskkill only inside a 5 s exited-parent grace window (PID-reuse guard); stop resolves only after reaping; service-worker `registration.waiting` prompted at load; code context anti-starvation (per-file caps, outline/omitted notes reserved) so one huge file cannot eat the whole budget.
- Thinking state is now a translucent red animation (wave bars + light sweep, reasoning tail fading in, fixed height, reduced-motion respected) instead of plain "Thinking…" text.
- Overflow checked at desktop/mobile/small widths; service worker cache v31. Windows ZIP unsigned, no installer; not run on real Windows/phone.

## 1.2.2 — 2026-12-17

- Heavy-coding-test fixes: reasoning stream fields (`reasoning`/`reasoning_content`/`thinking`) now show as live "Thinking…" progress instead of a blank screen, across OpenAI-compatible, Responses, Anthropic, Gemini, Ollama, Cohere, and Bedrock shapes; thinking text is never saved as the reply.
- Empty answer after the thinking budget is exhausted is diagnosed explicitly (with reasoning-token count) and retried once automatically with a raised output budget (at least 32,768 tokens, above the intensity cap); a second empty result explains how to fix it instead of showing a blank reply.
- TokenRouter and OpenCode Zen reasoning models (DeepSeek, GLM, Qwen3, GPT-5/o-series, Claude, Gemini, Grok, Kimi, thinking/reasoner names) now receive a native `reasoning_effort` field (low/high, max for DeepSeek; Off honestly maps to low). If a gateway rejects it, the existing one-time budget-fallback retry applies. Unknown custom gateways and non-reasoning models still get no invented field.
- Desktop code runner accepts bare `node --test` (standard test discovery in the guarded workspace, approval-gated); inline-eval/code-loading flags stay blocked with or without `--test`, and a parent `NODE_TEST_CONTEXT` no longer leaks into child test runs.
- Behavioral regression tests added (`tests/heavy-coding-122.test.mjs`, including a real bare `node --test` run); service worker cache v30. Windows ZIP unsigned, no installer; not run on real Windows/phone.

## 1.2.1 — 2026-12-17

- MiniMax review fixes (score 6.0/10 for 1.2.0; all verified findings fixed): chat search no longer kills the calendar scheduler/companion polling; storage-quota failures surface explicitly with progressive trimming instead of silent data loss, oversized checkpoints/attachments refused up front; malformed bridge cookies return 401 instead of crashing the main process and orphaning servers.
- Calendar: Run now is a preview that preserves the next occurrence, snooze no longer shifts recurring anchors, cancelled/disabled schedules never fire, quota failure defers instead of double-firing after restart, per-item tick isolation, double-fire guard, 200-schedule cap reported, DST wall-clock anchoring.
- Reasoning: Gemini Off really sends thinkingBudget 0 where supported (honest floor+note where not), no invalid minimal effort to o-series, thinking budgets clamped to effective output, Anthropic small-output note corrected, consistent per-family mapping, native reasoning fields never sent to third-party gateways.
- Coding/context: budgeter O(n²) freeze fixed (~11s to ~33ms on the stress case), CJK-aware truncation, history/image allowances shared and bounded, proposal case-canonicalization wired in app, CRLF proposals, $1 substitution, test-output/plan false positives, project loadReport surfaced instead of silent file deletion, runner head+tail output.
- Desktop/Android security: fail-closed cwd/workspace roots, inline-eval/npx/git-config arbitrary-code paths blocked, bridge tokens expire (7 days) and revoke on stop/kill-switch, kill-switch closes listeners, SIGKILL escalation survives parent exit, SSRF private-host policy, secret/code-loading env stripping, git-show secret paths blocked, gateway body caps, SSH strict host keys by default, openExternal validation, approval nonce/expiry/replay guards, cancellable code runs with concurrency cap, main-window render-process-gone reload. Android: cleartext/mixed content and backup disabled — LAN plain-HTTP endpoints (Ollama/MCP/bridge) now need HTTPS on Android; loopback still works.
- Behavioral payload-level regression tests added (app/core/desktop); service worker cache v29. Windows ZIP unsigned, no installer; not run on real Windows/phone.

## 1.2.0 — 2026-12-17

- Coding agent upgrade (clean-room, no copied internals): Plan first with a tickable checklist and Implement-this-plan; Implement (multi-file) alongside Explain/Refactor/Fix/Tests/Review; multi-file proposals with per-file diff hunks, validation warnings (truncation, placeholders, secret-like text, invalid JSON, bracket checks), selective apply, one checkpoint and one batch undo/redo step; truncated/duplicate/secret-path/unlabeled blocks rejected. Context is ranked (active, open, dirty, task-named, referenced, test counterparts) with intensity/provider-aware budgets, middle-truncation notes, and outline-only fallback instead of silent sequential truncation.
- Agent coding tools in chat on the active Code Studio project: list/read (line numbers, redacted)/search files, static Problems checks, exact-match edit (unique-match guard), guarded write (no silent overwrite), all approval-gated with checkpoint + undo as unsaved drafts. Desktop `code_run_command` and command-planner Run execute one allowlisted test/build command with no shell, native main-process approval, workspace-root cwd guard, secret-stripped environment, capped output, timeout, and process-group/tree cleanup including grandchildren. Browser/Android still never execute shell commands.
- Test output & fix loop: paste test/build output, parse failures with file/line links, and hand them to the AI fix action. Problems panel, checkpoint diff summaries with single-file restore, and search/replace as one batch undo step.
- Companion auto-refresh while the view is visible and paired (or bridge running): about every 5 seconds, visible last-updated, pause when hidden or manually, exponential backoff on error, no typing overwrite, timers cleaned up on leave/close. No QR/mDNS discovery yet.
- Global keyboard shortcuts (new chat, focus search, Settings, shortcuts/guide modal, section navigation) that never hijack typing except safe Ctrl/Cmd combinations; Escape behavior preserved.
- Composer pre-send estimate: approximate input tokens (prompt + history + attachments), intensity output budget and tool rounds, Deep/Max cost warning, near/over input-limit warning, updating live.
- Service worker cache v27. Windows ZIP remains unsigned with no installer; not yet run on a real Windows host or real phone for this version.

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
