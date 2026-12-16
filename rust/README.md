# AgentForge Rust Core by A.R.J

Dependency-free Rust mirror of AgentForge's pure permission, redaction,
digest, and command-risk functions. Phase 1 is shadow-only: JavaScript
in `core.js` remains authoritative, and `../rust-core.js` falls back to
it whenever the WASM core is unavailable.

Build with `./build.sh` (requires the `wasm32-unknown-unknown` rustup
target). See `../docs/RUST_CORE.md` for parity evidence, measured
benchmarks, and the migration plan.

Owner: A.R.J — https://github.com/ARJ-CODEX
