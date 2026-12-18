# AgentForge Rust Core by A.R.J

AgentForge is moving its pure, stateless core to Rust gradually, without
changing the user interface, stored data, or security decisions.

## Phase 1: shadow core (current)

`rust/` contains a dependency-free Rust crate, compiled to
`rust-core.wasm` (138,301 bytes) and loaded through `rust-core.js`. It
mirrors these pure functions from `core.js`:

- `globMatch` — permission glob matching (segment `*`, `**`, `**/`, `?`),
  counted in UTF-16 code units exactly like JavaScript
- `normalizePermissionRules` — including the rule that capping never
  drops a deny/ask restriction in favour of allows, and the exact JS
  cap formula (`Infinity`, `NaN`, and negative caps included)
- `evaluatePermission` — ordered rules, last match wins, secret-resource
  hard deny, matched-rule index
- `isSecretResource` — secret-looking path detection
- `redactCodeSecrets` — secret redaction, same pass order as JavaScript
- `argsDigest` — the caller supplies the stably stringified argument
  text; the Rust core redacts it before hashing, exactly like
  `argsDigest`, so a secret value never changes the digest
- `commandRisk` — command risk level and reasons, mirroring each JS
  regex alternative's boundaries and ordering

**JavaScript remains authoritative.** The Rust core runs in shadow
mode only: `shadowCompare` reports mismatches and never changes a
decision, and every loader entry point returns `null` when the WASM
module is unavailable or an input cannot cross the boundary safely,
so callers fall back to the JavaScript result. Inputs that cannot
cross safely are rule fields containing the `\x1f`/`\x1e` separators,
lone UTF-16 surrogates (which `TextEncoder` would replace), and
astral-plane text past a JS `slice()` limit (the cut can split a
surrogate pair, which UTF-8 cannot carry back). `shadowCompare`
samples cover globs, secret resources, redactions, commands,
evaluations (including the matched rule), normalizations, and
digests; samples whose Rust side returns `null` are skipped, not
counted as parity, and malformed samples never throw into the caller.

The core is not wired into the live permission path, the desktop
package, or the Android companion. It is exercised by tests only.

Not mirrored (JavaScript only): `ApprovalLedger`,
`permissionDecisionForTool`, workspace-boundary decisions,
secret-path extraction from tool arguments, tool classification, and
the stable stringifier itself (cycle/depth/bigint handling stays in
JS; the digest entry point takes its output as text).

## Parity evidence

`tests/rust-core.test.mjs` checks the Rust core against the JavaScript
oracle in six blocks: fallback-before-load, golden
permission/redaction vectors plus 300 deterministic random rule sets
and 600-rule cap cases, targeted audit corpora (secret paths, Unicode
glob/trim/caps, redaction, command risk, digest), a deterministic
differential fuzz (6,000 globs, 3,000 secret resources, 1,000 rule
sets with evaluations, 2,000 redactions, 3,000 commands), and
`shadowCompare` coverage including malformed samples. Native
`cargo test` covers the same audit cases inside the crate.

The 2026-12-18 audit additionally compared about 49,700 generated
cases (Unicode glob alphabet, secret-segment combinations,
percent-encoded paths, random rules/caps/fallbacks, redaction
fragments with Unicode whitespace, command-risk word combinations)
with zero mismatches after fixes. Divergences found and fixed in the
Rust core and loader during that audit included:

- Secret paths Rust missed: dotfile extensions (`.pem`, `.key`),
  mid-path `.env.*` segments, `service-account/.../*.json`,
  `.env:foo:bar` colon variants; and over-broad matches
  (`x.docker/config.json`, `api--key`) Rust wrongly flagged.
- Redaction Rust missed: `privatekey`/`authtoken`/`refreshtoken`
  key names, URL userinfo after digit-prefixed or over-long schemes,
  query `accesstoken`/`refreshtoken` params, and every pattern
  separated by non-ASCII JS whitespace (NBSP, U+FEFF, U+2028, ...).
  PEM handling is now case-sensitive and an unrelated END line no
  longer closes a private-key block early; token tails ending in
  `-` backtrack like the JS `\b`.
- Command risk now mirrors the JS regexes faithfully: pipe-to-shell
  without spaces (`curl ...|sh`), word boundaries (`xdocker`,
  `chmod 7777`, `cat .envrc`), ordering (`| sh curl ...` is not
  download-and-execute), and punctuation (`npm install;`).
- Glob, slicing, trimming, and lowercasing follow JS UTF-16 and
  whole-string semantics, including final sigma and astral text.
- The digest redacts before hashing; previously it hashed the raw
  text, so it disagreed with `argsDigest` whenever a secret was
  present.
- Two quadratic scans were removed: redaction rescanned the whole
  tail for absent alternatives per match (96 KB with a secret on
  every line took about 5.8 s; now about 13 ms), and the glob `**/`
  DP rescanned for `/` at every cell (8,000-char value: about
  80 ms; now about 0.13 ms).
- The loader strips no leading U+FEFF (`TextDecoder` BOM handling),
  validates every required WASM export before reporting ready, and
  never throws from `shadowCompare`.

Known parity limits, by design:

- The fallback inputs listed above return `null`; JavaScript decides.
- Final-sigma lowercasing approximates the Unicode case-ignorable
  set; exotic combining sequences around Σ may differ.
- JS quirks are preserved, not "fixed", in the mirror: for example
  `commandRisk` does not flag `echo hi > /dev/sda` (the JS `\b`
  before `>` cannot match there), `rm -r -f` with separate flags is
  high rather than critical, and redaction is not idempotent
  (re-redacting `[redacted-secret]` header values grows a `]`).
  Changing those is a JavaScript decision, not a shadow-core one.

## Measured benefit (honest numbers)

Local benchmark, Node 24.22.1, one pinned CPU, median of five
rounds, JavaScript (JIT, cached normalized rules) versus Rust/WASM
including boundary encoding, per operation:

| Operation | JavaScript | Rust/WASM |
| --- | ---: | ---: |
| Evaluate, 10 rules | ~3.9 µs | ~24.6 µs |
| Evaluate, 500 rules | ~26.9 µs | ~822 µs |
| Normalize, 500 rules | ~172 µs | ~994 µs |
| Glob, small | ~2.0 µs | ~3.6 µs |
| Glob `**/**/**/x`, 8,000 chars | ~253 µs | ~127 µs |
| Secret-resource check | ~5.4 µs | ~4.8 µs |
| Command risk, small | ~0.9 µs | ~6.0 µs |
| Command risk, 70 KB command | ~1.51 ms | ~9.02 ms |
| Redact, small clean text | ~5.5 µs | ~5.5 µs |
| Redact 224 KB clean text | ~27.9 ms | ~24.0 ms |
| Redact 224 KB, secret at tail | ~28.3 ms | ~24.7 ms |
| Redact 96 KB, secret every line | ~10.1 ms | ~12.8 ms |
| Redact 88 KB, cookie every line | ~8.8 ms | ~7.6 ms |
| Digest, 1.2 KB arguments | ~102 µs | ~104 µs |

WASM overhead: compile plus instantiate about 1.0 ms once
(`Rust.load` about 1.8 ms including validation); instantiating a
precompiled module about 41 µs. A `shadowCompare` sample set (one
glob, secret, redaction, command, and evaluation) costs about
64 µs on top of the JS decisions it checks.

Conclusion: crossing the WASM boundary per small call is slower than
the JIT, and re-encoding rules per evaluation loses badly to the
JavaScript WeakMap cache. Rust is ahead only for large-text
redaction (about 15%), long `**/` globs, and pathological digest
inputs where the JS key-name regex degrades. That is why Phase 1
stays shadow-only: no measured benefit for the live permission
path, and correctness parity must keep being proven before any
decision moves. **No shadow-to-primary switch has been made.**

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
