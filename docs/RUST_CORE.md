# AgentForge Rust Core by A.R.J

AgentForge is moving its pure, stateless core to Rust gradually, without
changing the user interface, stored data, or security decisions.

## Phase 1: shadow core (current)

`rust/` contains a dependency-free Rust crate, compiled to
`rust-core.wasm` and loaded through `rust-core.js`. It mirrors these
pure functions from `core.js`:

- `globMatch` — permission glob matching (segment `*`, `**`, `**/`, `?`)
- `normalizePermissionRules` — including the rule that capping never
  drops a deny/ask restriction in favour of allows
- `evaluatePermission` — ordered rules, last match wins, secret-resource
  hard deny
- `isSecretResource` — secret-looking path detection
- `redactCodeSecrets` — secret redaction, same pass order as JavaScript
- `argsDigest` hash — the 4-lane mix over the redacted, stably ordered
  argument text
- `commandRisk` — command risk level and reasons

**JavaScript remains authoritative.** The Rust core runs in shadow
mode only: `shadowCompare` reports mismatches and never changes a
decision, and every loader entry point returns `null` when the WASM
module is unavailable or an input cannot cross the boundary safely
(for example a rule field containing the `\x1f`/`\x1e` separators), so
callers fall back to the JavaScript result. The core is not wired into
the live permission path yet.

## Parity evidence

`tests/rust-core.test.mjs` checks the Rust core against the JavaScript
oracle: golden permission/redaction vectors, 300 deterministic random
rule sets, cap cases with 600 rules, glob/secret/redaction/risk
corpora, and digest equality. A wider local differential run compared
13,098 cases (glob, redaction, command-risk, and secret-resource fuzz
plus the structured corpus) with zero mismatches after fixes.

Known parity limits, by design:

- Length guards count Unicode scalar values in Rust versus UTF-16 code
  units in JavaScript; both are safe upper bounds, and inputs near the
  guard limits fall back to JavaScript decisions in shadow mode.
- Case folding uses Rust `to_lowercase`; exotic Unicode foldings can
  differ from JavaScript `toLowerCase`. Permission resources are
  normally ASCII paths and tool names.
- `commandRisk` mirrors the JavaScript pattern list with ordered token
  checks; it is a risk label, never a permission by itself.

## Measured benefit (honest numbers)

Local benchmark, JavaScript (JIT, cached normalized rules) versus
Rust/WASM including boundary encoding, per operation:

| Operation | JavaScript | Rust/WASM |
| --- | ---: | ---: |
| Evaluate, 500 rules | ~169 µs | ~2,568 µs |
| Normalize, 500 rules | ~613 µs | ~2,375 µs |
| Redact 220 KB clean text | ~58 ms | ~53 ms |
| Redact 220 KB, secrets at tail | ~96 ms | ~91 ms |
| Single glob match | ~0.4 µs | ~18 µs |
| Command risk | ~17 µs | ~26 µs |

Conclusion: crossing the WASM boundary per small call is slower than
the JIT, and re-encoding 500 rules per evaluation loses to the
JavaScript WeakMap cache. Rust is at parity or slightly ahead only for
large-text redaction. That is why Phase 1 is shadow-only: no measured
benefit yet for the live permission path, and correctness parity must
be proven before any decision moves.

## Next phases (only with measured benefit and parity)

1. Batch APIs (evaluate many calls against one encoded rule set) and a
   cached rule-set handle, then re-benchmark.
2. Large-text redaction/digest in the Rust core where the win is real.
3. Native (non-WASM) core for the desktop shell if batch parity holds.
4. Only then consider making Rust authoritative for a function, with
   the JavaScript implementation kept as fallback and oracle in tests.

DOM/state/UI, the desktop control service, PortManager, and
connection/MCP transports stay in JavaScript.

## Build

```sh
./rust/build.sh   # requires rustup target wasm32-unknown-unknown
cargo test --release --manifest-path rust/Cargo.toml
node --test tests/rust-core.test.mjs
```

Owner: A.R.J — https://github.com/ARJ-CODEX
