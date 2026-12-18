# Heavy coding test — 2026-12-17 (AgentForge 1.2.1)

Task: multi-file shop fix/extend (pricing, inventory, cart, new checkout, tests) driven through AgentForge core: ranked codeContext, parseCodingPlan, parseCodeProposals, validateCodeProposal, checkpointDiff, diffLines/diffHunks, parseTestOutput, desktop code-runner. Free models only, no paid spend. Google excluded.

## DeepSeek (TokenRouter deepseek/deepseek-v4.1-flash-1214-free, reasoning Max)
- OpenCode deepseek-v4.1-flash-free: HTTP 429 FreeUsageLimitError, retry-after 4309s; not retried.
- TokenRouter attempt 1 (max_tokens 16384): 196.9s, all 16384 completion tokens were reasoning, zero content.
- Attempt 2 (32768, brief-reasoning instruction): 182.8s, HTTP 200, finish stop, 11133 content chars, 14138 reasoning tokens, 5-step plan, 5 files proposed, 0 rejected, 0 validation errors/warnings.
- Applied selectively after checkpoint diff; tests 12/12 pass via node --test and via AgentForge code-runner (node --test tests/shop.test.mjs, exit 0). Independent hidden tests 3/3 pass (float drift/VIP/unknown code, atomicity/setQty/release cap, checkout sold-not-released).
- Fix loop not needed (first applied attempt green).

## GLM (TokenRouter z-ai/glm-5.3-flash-free, reasoning High)
- Heavy task: 90.5s read timeout (non-stream helper); streamed 262.9s and 242.7s, HTTP 200, 16108 reasoning chars, zero content chars, no finish_reason. Failed to produce code for the heavy task.
- Small control task: 74.9s, correct add() code, finish stop. Model works, heavy/long reasoning stream does not deliver content in time.

## AgentForge findings
1. Reasoning High/Max for TokenRouter/OpenCode Zen presets is honest budget fallback only: native=false, patch={}, request body has no reasoning field (model/messages/stream/max_tokens). Native reasoning_effort high/max only for official DeepSeek preset.
2. streamEventDelta ignores delta.reasoning and delta.reasoning_content (returns empty content): long reasoning streams show nothing and a reasoning-only stream looks like an empty reply. Needs reasoning display/progress and empty-content detection with retry guidance.
3. Code runner rejects bare `node --test` ("needs a script file"); `node --test <file>` and `npm test` work. Test-running UX should map/suggest the file form.
4. Empty-content finish (reasoning consumed whole budget) needs explicit detection: DeepSeek at 16384 produced zero content; AgentForge should warn/raise budget instead of presenting blank.
5. diffHunks(diffLines(...).rows) works; checkpointDiff/parse/validate/plan/test-output parsing all behaved correctly on real model output.

Untested: real Windows/phone, in-app UI driving (core driven programmatically), GLM heavy success, OpenCode after limit reset.
