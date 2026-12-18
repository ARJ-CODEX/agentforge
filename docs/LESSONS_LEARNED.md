# Lessons Learned

## Product decisions

- Free premium features are useful only when they remain reliable. Unsupported provider capabilities are shown honestly instead of being simulated.
- Demo media is labeled as local test media. Placeholder output must never be presented as real AI generation.
- Remote MCP over Streamable HTTP fits Android, web, and Windows. Local stdio MCP servers need a bridge because mobile and browser sandboxes cannot launch arbitrary desktop subprocesses.
- A single dependency-free web core keeps Android, Windows, web, and PWA behavior consistent and reduces bundle size.

## Lifecycle rule

No app may leave zombie processes or orphaned work. AgentForge therefore:

- Aborts in-flight AI, MCP, workflow, provider-test, and media requests on cancel or close.
- Closes MCP clients after each connection or tool call.
- Clears save and toast timers during cleanup.
- Revokes object URLs during cleanup.
- Prevents duplicate chat/workflow/MCP runs and duplicate media jobs.
- Uses a single-instance Electron shell and terminates tracked child processes with SIGTERM, then SIGKILL after a bounded wait.
- Saves state when the page is hidden and cancels active work on page hide.

## Optimization rule

Every app must be optimized. AgentForge uses:

- No runtime framework, CDN, or background polling.
- Debounced search and storage writes.
- Pagination for large memory, knowledge, activity, job, and gallery lists.
- Bounded conversations, messages, memories, documents, tasks, workflows, MCP servers, media jobs, media assets, and activity.
- Lazy-loaded gallery images and metadata-only audio/video preload.
- Transform and opacity animations with reduced-motion support.
- A tested core bundle budget (336 KB raw, about 87 KB gzipped) for HTML, CSS, core logic, UI logic, and the guide.

## Bugs found during development

- Media gallery capping originally sliced before invalid assets were filtered, allowing hostile entries to consume gallery capacity. Normalization now filters first within a bounded scan, then applies the gallery cap.
- Icon drop shadow expanded artwork outside the brand frame and into the launcher crop area. The shadow was removed so black remains only inside the gold frame and the complete frame stays in the safe zone.

## Prompt library

Prompt storage is local and works offline. Generation still uses configured APIs or MCP endpoints. Prompt drafts autosave locally, imports receive fresh IDs, invalid prompts are removed, and large libraries are capped and paginated.

## Testing

Tests cover hostile stored/imported data, secret exclusion, URL policy, calculator safety, memory and document search, SSE parsing, MCP JSON and SSE responses, MCP cancellation, media capability states, hostile media URLs, media response validation, large galleries, desktop security settings, workflow files, icon declarations, and bundle size.

## User guide and distinct experience

- Keep the complete guide both in GitHub (`GUIDE.md`) and inside the app.
- Give each app a distinct menu/animation character when needed so apps do not feel repetitive.
- Record approved rules and lessons learned, then reuse them in later apps.

## Code Studio

- Depth matters more than feature-count theater: AI edits require diff review, checkpoints, undo, and an explicit Save boundary.
- Draft autosave and saved content are separate states. This gives crash recovery without pretending every keystroke is a committed save.
- Import is a trust boundary. Validate paths, sizes, counts, binary content, and secret-like files before data reaches storage or AI context.
- Browser/Android command execution must not be simulated. Plan and risk-score locally; execute only through an approved MCP server or the user's own terminal.
- A dependency-free editor keeps CSP, offline behavior, bundle size, and platform consistency, but it is not a language-server IDE and must be described honestly.
- Large-project performance needs caps and pagination in explorer, search, syntax preview, outline, and diff rendering.

## Deep bug-hunt lessons

- A modal that opens a confirmation must stack, not replace. Replacing the underlying form destroyed MCP results and unsaved edits.
- Normalization helpers need one shared ID set per collection; a fresh set per item preserves duplicate IDs.
- Timeouts must cover reading the response body, not only receiving headers, and size caps must be enforced while streaming.
- AI proposals need provenance: project ID, target path, and exact base content. Without it, Apply can overwrite newer edits or write into another project.
- Manifest and precache declarations must match real files. Declaring an SVG as PNG and precaching a 351 KB embedded-PNG SVG broke install metadata and startup performance.
- Approval settings for tool execution are a safety invariant, not a preference. Disabled servers must also be enforced at every call site.
- Delete-all and import are lifecycle boundaries: cancel every run type and invalidate stale async completions with an epoch counter.
- Corrupt local data must be quarantined before starting clean; silently falling back to defaults turns recoverable corruption into data loss.
- ZIP import must verify CRC and bounds and cap inflation while streaming; declared sizes can lie.
- Test the packaged layout, not only the repository layout: missing `guide.js` in the desktop file list and copying the whole repo into Android were invisible in web testing.

## Streaming, tools, and storage re-check lessons

- A chat that only sends `stream: false` and never sends tool definitions is not an agent, however complete the surrounding UI looks. Verify the wire format: tool definitions out, fragmented `tool_calls` in, approval, execution, `tool` role result back, next round.
- Cancellation must preserve partial streamed content. Discarding it turns a deliberate stop into data loss; mark it as partial instead.
- A total request timeout kills long streamed answers. Use an idle timeout that resets per chunk, plus byte and content caps enforced while reading.
- Providers differ: some reject `tools`, some reject `stream`. Retry in that order on 400/404/422 only when no partial content was shown, and surface the fallback.
- localStorage is for metadata, not media. A single multi-megabyte data URL can exhaust the quota and then every unrelated save fails. Store bytes in IndexedDB, keep a stored flag in state, migrate existing data URLs, and keep delete/import/delete-all in sync.
- Platform defaults can silently break a headline feature: Android cleartext/mixed-content off made LAN HTTP providers unreachable. If the app layer already restricts HTTP to private hosts, the platform flags must match that policy and the tradeoff must be documented.
- Redaction patterns must cover how secrets actually appear: environment assignments with prefixes, camelCase JSON keys, and non-Bearer authorization schemes, not only `api_key = "..."`.
- Command-risk matching needs normalization first; quote obfuscation (`r''m`) defeats naive word patterns.

## Pro / Support honesty

- A client-side license-key checksum only catches typing errors; it is never proof of purchase. Until a real verification service exists, a format-valid key must stay "pending verification" and unlock nothing.
- Sponsor/crypto placeholders must be visibly disabled with empty config values. Inventing a wallet address, checkout link, or price would mislead users and create a fraud target.
- Free must remain the complete current product when Pro is introduced. Gate only future extras through entitlements; never move existing features behind a paywall silently.
- License status is device-bound secret-adjacent state: store only a masked key, exclude it from exports, strip it on import, and clear it on delete-all.

## Animation and performance lessons

- An entrance animation on a persistent container runs once. Attach view motion to a fresh wrapper per navigation, and keep in-place re-renders still so typing, saving, and streaming never flash lists.
- Animate entrances and exits together; a panel that slides in and vanishes on close feels broken. Return focus immediately and remove the node after the exit; reduced motion removes it instantly.
- Never animate width/top/filter/box-shadow. Progress is scaleX, panels are translate/scale, feedback is opacity. Test-enforce the allowed keyframe properties.
- Streaming must coalesce DOM writes to one animation frame; reading scrollHeight per token forces layout per chunk. Autoscroll only when the user is near the bottom.
- Per-keystroke handlers must not split or rebuild whole documents. Cache line counts, repaint gutters only on change, debounce persistence, and refresh previews in idle time.
- Screenshot every overlay state. The mobile drawer backdrop sat above the sidebar and blocked menu taps; only the screenshot and a hit test exposed it.
- Headless software-rendering timings are pessimistic and noisy; compare long-task counts, DOM node counts, and structure, not single absolute numbers.

## Skills, providers, intensity, and Linux lessons

- A skill format is not a safety model. Transport, authorization, sandboxing, and execution policy must be defined by the host app; AgentForge therefore accepts declarative instructions only and keeps tool approval mandatory.
- Installed skills must start disabled, external ownership/license must remain visible, and permission increases need review before update.
- Reasoning controls are provider- and model-specific. Sending a plausible but unsupported field can break an otherwise valid request, so native patches need a conservative known-support table plus budget fallback and one safe retry without the native field.
- Provider presets are not interchangeable endpoints. Adapter, auth header, streaming event shape, tool-call shape, model discovery, and media capability must be tested per family.
- Packaged desktop file lists must include every runtime data file. Adding `skills-data.js` to web/PWA without desktop packaging would have broken installed apps while browser tests stayed green.
- Readable type and no-overflow layout need explicit tests with long labels, small screens, and large fonts; shrinking text to fit is not an acceptable fix.
- API keys in browser/local app storage are device-profile secrets, not vault-grade storage. Exports exclude them and UI warns users, but a future desktop build should use operating-system secure storage where feasible. On Linux, Electron data follows XDG user directories; protect the profile directory and do not claim Secret Service storage until it is implemented and tested.
- Packaged Electron file lists must map files outside the desktop folder explicitly. A web test can pass while the installed app contains only `main.js`; always inspect the ASAR and smoke-test the packaged binary.
- Provider catalogs can contain models using different protocols. A preset must not claim every catalog model works through chat completions; route by verified metadata or label the limit honestly.

## Contributor credit policy

- Verified bug reporters may opt in to public credit by chosen display name and GitHub profile.
- Never publish contributor credit without both verification and explicit consent; anonymous and pseudonymous reporting must remain available.
- Keep private data, secrets, and sensitive security details out of public reports and contributor entries.
- Credit is recognition only and does not change A.R.J ownership, copyright, licensing, payment, or decision authority.

## Protocols, folders, attachments, companion, and usage

- Protocol names are user-facing contracts: keep the six selector labels exact, map each to one adapter, and test endpoint/auth/output field/stream events/tool continuation/usage/errors/cancellation per protocol with mocks plus live free/credentialed providers where available.
- Input token limits are estimates unless a provider tokenizer/usage response proves otherwise. Truncate oldest complete units first, preserve tool-call/result groups, count attachment extracted text and tool definitions, warn visibly, and never let thinking budgets exceed the configured output maximum.
- Conversation organization must preserve legacy data: folders, pin, archive, search, move, rename, export/import preview, Merge/Replace, and Undo need hostile validation and secret redaction; attachment metadata may export, image bytes and tokens must not.
- Attachments are untrusted input. Validate type, magic bytes, size, dimensions, archive entries, secret-like filenames, binary-in-text, and extracted-text caps before context use. Route images to vision/OCR only when supported; otherwise warn and send metadata/extracted text.
- Desktop is primary; phone is a controller. Pairing requires short-lived code, desktop approval, scoped token, hash-only desktop storage, rate limits, revoke, and honest unreachable states. Never fake a remote connection or expose a LAN bridge to the public internet.
- Usage bars must label source: provider headers/API, user limit plus local ledger, local estimate, or unknown. Do not invent provider quotas or billing usage.

## Secure side browser

- A side browser must be a separate trust boundary: dedicated partition, no preload/Node/IPC for pages, validated navigation, blocked downloads/permissions, and popup-to-tab policy.
- Closing a panel must destroy page views/iframes and timers, not merely hide them; tab metadata can remain for reopening without zombie processes or connections.
- Iframe embedding is not equivalent to a desktop browser. Report frame refusal honestly and provide Open externally.

## Visual annotation

- Store marks in normalized 0-1000 image coordinates, not display pixels, so zoom/resizing/export cannot move the edit target.
- Send both the annotated PNG and structured coordinates/notes; vision alone can misread small markers.
- Cross-origin iframe capture is not available safely on web/Android. Ask for a screenshot and label the limit honestly; desktop capture must stay behind validated IPC.

- Computer control must be opt-in, visible, rate-limited, and instantly revocable. Sensitive actions ask in every permission mode; secure desktops and Wayland restrictions are platform safety boundaries, not bugs to bypass.

## Run-engine lessons

- Permission presets are not enough: ordered rules need last-match-wins, deny must beat Full Access, secret resources need hard-deny with only exact-path explicit allow, and external paths need a separate boundary decision.
- Child agents must inherit parent denies as final rules and a hard depth cap; otherwise delegation becomes permission widening.
- Compaction is lossy: label summaries, preserve the original branch, keep the recent tail, prune tool output first, and allow exactly one overflow retry.
- Branching and staged revert must be non-destructive until the user commits by sending; Redo cancels the staged state.
- Command templates are text expansion only. Arguments must stay literal so shell metacharacters cannot become execution.
- Every run surface needs lifecycle cleanup: abort controllers, remove listeners/timers, close MCP clients, and guard late reports after reset or quit.

## System Ports lessons

- Port forwarding must default to loopback; convenience must never silently become LAN/public exposure.
- A token shown once and stored only as a hash, plus expiry/rate-limit/audit/revoke, is the minimum for network exposure.
- Raw TCP cannot authenticate safely, so LAN/public mode is an authenticated HTTP gateway and SSH remote binds stay on remote localhost.
- Managed servers and tunnels need process-tree cleanup and a visible kill switch to prevent zombie listeners.

## Security review lessons (2026-12-16)

- A permission rule must authorize every extracted action, not only the first/read action. Test broad rules against MCP, network, edit, shell, connection, and control tools.
- Secret detection must include non-resource arguments and encoded/Windows path variants, not only the primary resource.
- Status, mode, storage, OAuth, and provider-envelope errors must fail closed. Never reuse stale enabled state, clamp required IDs to a real resource, or report disconnect success before storage writes are verified.
- Reset/delete-all must inventory every separate store (connections, OAuth pending state, browser, layout, drafts, audit, corrupt backups), not only the main workspace state.
- Review packages must include tests and E2E evidence with an inventory/checksums so claims are verifiable.

## MiniMax rereview5 lessons (2026-12-16)

- A security scan window is a bypass: truncating secret scans at 50k/20k let padding hide a secret value/path past the window and reach auto-approval. Scan the full bounded input, and anything beyond the scan cap must fail closed (ask/deny), never silently pass. The same applies to entry-count, depth, and queue caps in argument walks.
- Glob-to-regex translation is a ReDoS surface: `*a*a*a...b` against long input hangs a backtracking engine. Use an iterative DP wildcard matcher (O(tokens x value)) for permission patterns, and regression-test adversarial patterns with a time bound.
- Every queue needs a cap and a defined overflow behavior: companion task/file/pairing queues reject with 429, approval decisions and child reports drop oldest, and the control action queue denies when full. Unbounded queues are a memory-exhaustion path even from an authenticated peer.

## Companion pairing and native release lessons (2026-12-16)

- A pairing code typed on the phone must survive UI re-renders: keep it in transient in-memory state (never persisted or exported), restore it into the recreated input, and clear it after pairing or disconnect. Recreating the input empty forced retyping before token collection.
- Bridge approve/revoke/snapshot handlers must be exported functions shared by Electron IPC and tests, so the full request -> approve -> token -> status/task/approval/file -> revoke flow has automated end-to-end coverage instead of stopping at waiting-approval.
- Staged copies drift: re-stage `mobile/www` and rebuild `desktop/dist` from current source before every release, and verify the packaged `core.js`/`app.js` hashes match the repository copies.
- Gradle in this build environment needs an IPv4 stack for daemon communication, a local file-based Maven cache when the egress proxy breaks Java TLS, and build-tools 35 for every Android module. A full `/tmp` silently breaks artifact downloads; keep caches on the workspace volume.
- NSIS/portable Windows targets need a Windows host or 32-bit Wine for the uninstaller edit step; without one, ship the honest Windows ZIP and state that clearly instead of claiming an installer.

## Back law (2026-12-17)

- Root exit must ask Stay/Exit on Android and desktop alike; internal Back stays immediate unless unsaved data or a running operation would be lost. AgentForge's dirty-modal guard was unreachable from Android hardware Back because no Capacitor `backButton` listener was registered (the plugin defaulted to WebView history), and the Electron window closed with no dialog. Fix: register the Capacitor listener and route it through the same in-page back logic as the on-screen Back button; intercept Electron `close`, ask in-page, and only close after a confirmed-exit IPC sets an allow flag (quit paths set `quitting` first so app quit is never trapped).

## Desktop overflow audit (2026-12-17)
- Grid tracks default to min-content sizing: a long unbroken folder/chat/agent name stretched `.sidebar-chats` past the 280px sidebar column (sidebar scrolled sideways, rows clipped/shifted at 1440px) and stretched single-column chat/grid layouts past an 800px window; card headings with unbroken names overflowed their frame. Fix in `style.css`: pin sidebar/nav/grid/chat tracks to `minmax(0,1fr)`, `min-width:0` on flex/grid children, `overflow-x:hidden` on the sidebar, `overflow-wrap:anywhere` + tabular numbers on headings/stats/tables.
- Horizontal entry/toast/message slide animations pushed full-width content past the viewport edge during the animation (measured right edge 804px in an 800px window). Entry motion is now vertical only.
- Verified with seeded long unbroken labels/numbers at 800x600, 1024x768, 1280x800, 1440x900, default and 22px root font, across chat/sidebar, Skills, sections nav, Settings, Guide, Connections, and a modal: no document horizontal scroll, no element beyond the viewport, no unclipped text overflow.

## Windows desktop hardening (2026-12-17, MiniMax desktop-skill lessons)

- `child.killed` is set by the first `kill()` call, so gating SIGKILL escalation on `!child.killed` is dead code; gate on `exitCode`/`signalCode`. Escalation timers for safety cleanup must not be `unref()`'d, and must snapshot their targets so children tracked later are not killed by an earlier stop.
- Stopping a record whose parent already exited must still signal its process group/tree, or forked grandchildren (watchers holding stdout pipes) orphan. On Windows there are no process groups: `taskkill /PID <pid> /T [/F]` is the tree kill; a Job Object with `KILL_ON_JOB_CLOSE` needs a native module and must not be claimed without one. If the parent PID is already gone, taskkill cannot find reparented grandchildren — that residual risk stays until a Job Object or real-Windows verification exists.
- A fixed 900x640 minimum window overflows small displays at 150-200% DPI scaling; clamp initial/minimum size to the display work area (DIP).
- Path validation must use the target platform's rules (`path.win32` for win32: drive letters, UNC, long/non-ASCII paths) even when tests run on Linux, or Windows system-folder guards silently never match.
- Honesty: no real Windows host was available. Windows behavior is unit/static-tested only (taskkill argument construction with injected spawn); SmartScreen, DPI per-monitor behavior, uninstall leftovers, and update rollback are documented, not verified.

## Kill-switch, escalation, and exit-focus fixes (2026-12-17)

- Every spawn site needs the same tree-kill contract, not just the dev-server manager: control helpers and launched apps were spawned without `detached`, so the negative-PID group kill could never reach their grandchildren, and `emergencyStop` killed only direct children with an `unref()`'d escalation timer that might never fire. Fix: POSIX `detached: true` (own process group), shared tree kill (group signal / Windows `taskkill /T [/F]`), snapshot targets, non-`unref()`'d forced escalation, and reap helper grandchildren when the helper itself exits.
- `exitCode` stays `null` when a parent dies by signal; checking it alone misses signal-killed parents and waits for an `exit` event that already fired. Gate on `exitCode !== null || signalCode`. Concurrent stop/kill-switch calls must join one stop promise, and `killSwitch` itself needs a hard-settle bound that force-kills and clears registries instead of hanging the quit path.
- Electron `before-quit` must wait (bounded) for `killSwitch` plus tracked-child escalation: quitting immediately when the tracked set was empty, or after a fixed delay shorter than the SIGKILL escalation, abandoned stubborn dev-server trees mid-kill. Tracked children stay registered briefly after exit so their groups/trees can still be reaped, then are pruned to avoid leaks.
- Exit-dialog focus: a generic modal that focuses its close button leaves the safe choice unfocused, and dismissal (Escape/backdrop/Back/close) that bypasses the Stay action left `exitPromptOpen` stuck true so the prompt could never reopen. Fix: the first choice in every `showChoice` is the safe default (Stay/Cancel/Later) and receives initial focus synchronously plus next frame (rAF alone can be delayed in backgrounded/headless windows), Tab traps focus back into the dialog when it has escaped, focus returns to the pre-dialog element, and dismissal fires an `onDismiss` callback only when no explicit choice was clicked — Escape acts as Stay.
- Guide sync: `guide.js` must embed `GUIDE.md` verbatim (version 1.2.0, MCP `clientInfo.version` 1.2.0); a Windows platform-notes paragraph added to `GUIDE.md` had not been synced, failing `download-docs`. When regenerating the embedded literal, never pass JSON through a regex replacement string — backslash escapes are reinterpreted and corrupt the file; use a replacement function or string splicing.
- Honesty: Windows tree-kill (`taskkill /T [/F]`), SmartScreen, and DPI behavior remain unit/static-tested only; no real Windows device was available. POSIX process-group behavior and exit-dialog focus are real-spawn/real-Chromium tested.

- Coding proposals (2026-12-17): single largest-fence extraction silently dropped multi-file replies and could apply truncated files. Parse labeled `File: path` blocks, reject truncated/duplicate/secret/unlabeled blocks, validate shrink/placeholder/secret/JSON/brackets, apply selectively as one checkpoint + batch undo.
- Ranked context (2026-12-17): sequential project context truncated whichever files sorted last, often the referenced ones. Rank active/open/dirty/task-named/referenced/test files, budget by intensity and provider limit, middle-truncate with a visible note, outline-only fallback.
- Desktop command runner (2026-12-17): allowlist + no shell + native approval + workspace-root realpath guard + secret-stripped env + output cap; timeout must kill the process group/tree and be proven with a real grandchild heartbeat test, not mocks. Quoted arguments may contain parentheses; operator checks must ignore quoted spans.
- Companion polling (2026-12-17): poll only while visible and paired, pause on hidden, back off on error, never re-render over typing, and clear the timer on view leave/disconnect/cleanup (no zombies).

- Calendar scheduling honesty (1.2.0): in-app scheduling is not an OS alarm. State the app-must-be-running limit in UI and guide, fire missed items once on next start, skip repeat occurrences instead of bursting, and defer agent tasks when a run is active.
- Reasoning levels (1.2.0): Off/Low/High/Max must map per provider/model real capability (effort, thinking budget/level, on/off) with an explicit fallback note; Auto preserves intensity-derived behavior so existing users see no silent change.

- MiniMax 1.2.0 review (6.0/10, fixed in 1.2.1): a stray clearTimeout in a search handler killed the scheduler; quota errors were swallowed; a malformed cookie crashed main. Lessons: behavioral tests (typing, quota-full storage, malformed payloads to a real server) catch what regex/source tests miss; every timer has one owner; save() must report failure to callers; decode untrusted input defensively; allowlists must block inline-eval equivalents (node -e, python -c, npx, git -c), not just shell metacharacters; tokens need expiry+revocation; kill-switch must close sockets, not just registries.
- Heavy-coding live test (fixed in 1.2.2): reasoning models stream thinking in `reasoning`/`reasoning_content`, not `content` — ignoring those fields makes long runs look blank and a budget-exhausted reply look empty. Always surface thinking as progress, diagnose empty-content-with-reasoning explicitly, and retry once with a raised output budget. Named gateways (TokenRouter/OpenCode Zen) pass `reasoning_effort` through for reasoning models; unknown custom gateways still get no invented fields, with the rejection fallback as the safety net. Bare `node --test` is a standard safe test form; a leaked `NODE_TEST_CONTEXT` makes child test runs silently skip files.
- 1.2.4 DeepSeek re-review: allowlisted wrappers launder blocked commands — validate nested exec recursively; install commands fetch/run remote code, outside runner approval model. Cleanup promises must resolve on every settle path (parent close after escalation hung the slot); behavioral real-process test caught it. EPERM = alive, not dead.

- Chat declutter (1.2.5): three visible columns (sidebar + conversation list + chat + side panel) read as clutter and hid the chat itself. One central chat column; everything else is a hidden drawer behind a toggle. Duplicate New Chat x3, redundant Back/title, Guide float, and empty More bar removed in chat view.

- 1.2.6: chat chrome belongs in the hamburger menu (rows + tools), not in a chat header or above the composer; new-chat is a compose icon. Disposable chats must be stripped at save-time, not just flagged. Guide regeneration: never use re.sub replacement strings with JSON (backslash escapes corrupt the literal) — use index splicing.

- Compaction (1.2.8, MiniMax 6/10 on 1.2.7): threshold on the raw limit + summary capped at half the window refilled tiny windows to 79%, ~60 tokens below re-trigger (thrash). Fix: effective budget (limit − capped output/tool/safety reserves), auto at 80% of effective, target ~40% of limit with summary budget = target − tail, minimum 25% projected saving for auto-compaction, one canonical estimator for every displayed number, uncapped percent.
- Collapsible chat (1.2.9): reasoning text and compaction summaries are noise by default — render both as closed `<details>` rows (native tap/keyboard behavior), keep open state across re-renders (run flag / opened-id set), and keep streaming updates writing into the hidden node so opening mid-stream shows current text.
- No-loss persistence (1.2.10): a single localStorage blob is one clear/corrupt/quota event from losing every chat and memory, and a second tab silently clobbers the first. Mirror every verified save to IndexedDB, union-merge on boot and on cross-tab `storage` events, tombstone deletions so merges cannot resurrect them, checkpoint streaming replies into the conversation (status `streaming`, hidden in render, filtered from provider context) and recover them as `interrupted`. Mobile footer: an attachment hint row wrapping to three lines made the composer 192px; overlay attach/camera on the textarea and keep one 44px control row (127px total). Backdrop blur is banned everywhere, not just animated.

- RTL (1.2.11): Arabic text rendered in correct word order by the bidi algorithm even in an LTR paragraph, but alignment and end punctuation were wrong. `dir=auto` on the composer and each chat text surface (not the whole bubble, so meta/actions stay LTR) plus `text-align:start;unicode-bidi:plaintext` fixes it; verify by typing real Arabic in Chromium and checking computed direction, not by reading code.
- Composer auto-grow (1.2.12): a fixed-height textarea hides multi-line drafts behind internal scroll. Fit height from scrollHeight on every input (plus first paint for restored drafts, send-clear, and visualViewport resize for keyboard/rotation), cap it (38dvh phone / 42dvh desktop) and only then enable internal scroll; add border widths to scrollHeight or the last line clips. Verify in real Chromium by typing, checking scrollHeight <= clientHeight below the cap and capped+scrollable above it.
