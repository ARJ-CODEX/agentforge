# DeepSeek self-review — 2026-12-17 (AgentForge 1.2.2 reviewing itself)

Model: TokenRouter `deepseek/deepseek-v4.1-flash-1214-free` (free only), reasoning Max
(`reasoning_effort: "max"` per AgentForge `reasoningPlan` for the TokenRouter preset,
native=true). Driven programmatically through AgentForge core (`codeContext`,
`rankCodeContextFiles`, `reasoningPlan`, `providerRequest`), not the in-app UI.
No secrets sent: context is `redactCodeSecrets`-processed by `codeContext`, and the
prompt was additionally scanned for key patterns (none found).

## What was actually sent (honest scope)

Not the whole project. Priority files only, each through AgentForge `codeContext()`
with a per-file cap; large files truncated head+tail with markers, middles unseen:

| File | Lines | Chars | Sent cap (attempt 2) |
|---|---|---|---|
| core.js | 5,216 | 358,267 | 22,000 |
| app.js | 7,477 | 480,363 | 18,000 |
| desktop/main.js | 929 | 47,437 | 9,000 |
| desktop/code-runner.js | 452 | 22,712 | 8,000 |
| desktop/ports.js | 851 | 44,243 | 8,000 |
| desktop/control.js | 703 | 42,247 | 8,000 |
| connections.js | 625 | 50,950 | 6,000 |
| index.html | 80 | 4,634 | full |

## Attempts

1. Larger context (prompt 185,970 chars / 50,278 prompt tokens), max_tokens 32,768:
   HTTP 200, 334.8 s, **zero content** — all 32,768 completion tokens were reasoning
   (113,904 reasoning chars), finish `length`. Same failure mode as the heavy coding
   test at 16,384. Note AgentForge's own Max cap here is 16,384 effective output
   tokens (`reasoningPlan.maxTokensCap`), so in-app this prompt size would very
   likely also return empty before the 1.2.2 empty-content retry raises the budget.
2. Smaller context (prompt 86,284 chars / 23,579 prompt tokens) + explicit
   "output under 7,000 chars, start with score": HTTP 200, 148.6 s, finish `stop`,
   4,939 content chars, 9,652 reasoning tokens. Review below is from this attempt.

## DeepSeek verdict: 6.5/10

"Strong safety/lifecycle engineering and broad provider support, but coding-agent
depth is still mid-tier: no LSP/debugger/terminal/live FS, whole-file apply,
heuristic context, and no autonomous verify-fix." No Critical confirmed from the
visible snippets.

### High (DeepSeek)
1. `app.js loadState()`: corrupt-state quarantine writes `raw.slice(0, 2000000)`
   to localStorage in a catch that swallows quota errors; truncated/failed
   quarantine = silent workspace-loss risk.
2. `app.js doExitApp()`: `save(true)` return value ignored though it can return
   `false` (not persisted); exit proceeds after failed save.
3. `app.js syncMediaStore()`: clears IndexedDB first, then re-adds only
   `data:`-URL assets via `persistMediaAsset()`; IDB-only assets or failed puts
   are destroyed by the clear.

### Medium (DeepSeek)
- `desktop/main.js killChildTree()`: Windows `taskkill /PID /T` even for exited
  parents kept 60 s — PID reuse can kill an unrelated tree.
  `stopChildProcesses()` resolves after issuing SIGKILL, not after reaping.
- `desktop/code-runner.js inlineCodeViolation()`: `node --run <script>` not
  blocked; npm/pnpm/yarn scripts invoke a shell, so "no shell" holds only for
  the direct command.
- `desktop/code-runner.js gitViolation()`: `git log -p` / `git show <commit>`
  allowed; secret checks inspect arguments only, history can print secrets,
  `redactOutput()` is pattern-based.
- Service-worker update: only `updatefound` listened to; an already-`waiting`
  worker at load is not prompted; 1,500 ms fallback reload can reload old version.

### Coding weaknesses / improvements (DeepSeek, ranked)
Allowlisted-not-sandboxed execution (no CPU/memory/network caps, no FS jail
beyond cwd); no hunk apply/3-way merge; no symbol graph/test-impact; no
command side-effect rollback; untrusted-output trust boundary unverified.
Fix order: (1) data-loss paths, (2) runner hardening incl. `node --run`,
(3) hunk apply + merge UI, (4) persistent plan + verify-fix loop,
(5) side-effect checkpoints, (6) Windows Job Objects/PID start-time check,
(7) SW waiting check. Strengths praised: CSP, secret redaction, allowlist,
process-tree kill, bounded queues, token TTL, approval ledger, companion
pairing, 334 tests, accessibility/reduced-motion/Back law.

## Verification of DeepSeek claims (checked against source)

| Claim | Verdict |
|---|---|
| Quarantine `raw.slice(0,2000000)`, quota catch swallowed | **True** — app.js:169-172; toast only if quarantined (app.js:7432) |
| `doExitApp` ignores `save(true)` false | **True** — app.js:7455; contract documented app.js:240-243 |
| `syncMediaStore` clear-then-re-add, `data:`-only | **True but narrower** — app.js:233-238; only caller is `resetWorkspace` (app.js:7257), so risk is import/reset with IDB-only media, not everyday sync |
| `taskkill` on exited parent / PID reuse | **True** — desktop/main.js:49-58, comment admits residual risk, no Job Object |
| `stopChildProcesses` resolves before reaping | **True** — main.js:76-85 resolves right after SIGKILL issue |
| `node --run` allowed | **True** — `inlineCodeViolation("node",["--run","test"])` returns `""` (executed) |
| `git log -p` / `git show HEAD` allowed | **True** — `gitViolation` returns `""` for both (executed); output redaction is the only guard |
| SW `registration.waiting` not checked | **True** — only `updatefound` at app.js:7407; fallback reload app.js:7421 |

## Own findings from running this (not DeepSeek)

1. **Ranked context starvation**: `codeContext(project, core, "project", 60000)`
   on AgentForge itself returns 60,000 chars containing only truncated core.js —
   app.js/desktop files get neither content, outline, nor even the
   "not included" note (it does not fit). One huge active file eats the whole
   budget; per-file caps or outline-first allocation are needed for real repos.
2. **Reasoning Max + large context = empty reply risk**: 50k-token prompt burned
   32,768 reasoning tokens with zero content despite a brief-reasoning
   instruction. The 1.2.2 empty-content diagnosis/retry helps, but Max should
   also shrink context or warn before sending at this size.

Untested: in-app UI driving, real Windows/phone, unseen file middles.

## Re-review after 1.2.3 fixes — DeepSeek score 7.2/10 (was 6.5)

Sent again 2026-12-17 via TokenRouter `deepseek/deepseek-v4.1-flash-1214-free`,
reasoning Max, streaming, prompt 44,067 chars through AgentForge `codeContext`
(45k cap, anti-starvation allocation), finish `stop`, 245.8 s, reasoning
19,256 tokens. First non-streaming attempt disconnected after ~270 s with no
response; retry streamed with smaller context.

DeepSeek verified from excerpts: `node --run` blocked, taskkill 5 s grace,
stop-reaping poll (bounded), corrupt-state flags, thinking animation +
reduced motion. Several fixes were outside the truncated excerpts (git
history patch, media sync, SW waiting, codeContext caps, footer selectors)
and were reported-only to it.

Remaining findings it raised (not yet fixed, verify before applying):
High: nested package-manager exec bypasses (`pnpm/yarn/bundle exec node -e`),
install commands fetching remote code, `npm run` vs `node --run` policy
inconsistency; possible code-runner active-slot deletion timing.
Medium: stop resolves after 3 s deadline even if alive, EPERM treated as
dead, POSIX group-leader assumption, Windows missing-exitedAt orphan edge,
broad CSP connect-src/frame-src.
Low: SIGTERM/SIGINT not awaiting stop, boot guard before init,
normalizeProtocol fallback, parseTokenLimitInput message.
Next fix order per DeepSeek: runner bypasses, run() lifecycle, process
cleanup, CSP tightening, verification tests, minors.
