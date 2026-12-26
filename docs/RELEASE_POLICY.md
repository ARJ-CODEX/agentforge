# AgentForge Release Policy

By A.R.J. This document is the release checklist for AgentForge
(Windows/Linux desktop primary, Android companion). It describes what
must be true before a release is published. It never claims signing,
testing, or hardware verification that did not happen.

## 1. Tests gate every release

- The full suite (`node --test tests/*.test.mjs`) must pass before any
  platform build. All three CI workflows
  (`.github/workflows/windows.yml`, `linux.yml`, `android.yml`) run
  the suite as a step before building; a failing test fails the job
  and no artifact is produced.
- Test honesty: label what was actually exercised. Real-process,
  real-filesystem, and loopback-bridge tests run for real on the CI
  host (Linux). Windows-specific paths (process-tree kill, helper
  commands, path aliases) and Android device behavior are simulated
  or statically checked unless a real Windows machine / real phone
  run is recorded in the changelog. Simulation is never reported as
  real-device verification.

## 2. Version and changelog sync

One version number everywhere. Before tagging `vX.Y.Z`, all of these
must agree (enforced by `tests/platform-release.test.mjs` and
`tests/download-docs.test.mjs`):

- `desktop/package.json` and `desktop/package-lock.json` (root entry)
- `mobile/package.json`
- `mobile/android/app/build.gradle` `versionName`, with
  `versionCode` = the version digits concatenated (1.2.18 → 1218);
  the code must be higher than the last shipped APK
- `README.md` / `GUIDE.md` current-version line and asset names
  (`guide.js` is synced verbatim from `GUIDE.md`)
- `CHANGELOG.md`: move the `Unreleased` entries into a dated
  `## X.Y.Z` section at the top; the top released section must match
  the package version
- `release/RELEASE_NOTES.md` for the version being published

## 3. Checksums and build info

- Every release publishes `SHA256SUMS` covering every downloadable
  asset (and `RELEASE_NOTES.md`). Verify before publishing:
  `sha256sum -c SHA256SUMS` in the release folder must pass for all
  entries. CI generates `SHA256SUMS` plus `BUILD-INFO.txt`
  (product, version, platform, commit, ref, UTC build time, Node
  version, signing status) for each platform artifact.
- Checksum verification proves the download matches what was
  published; it does not replace code signing.

## 4. Signing readiness (no fake signing)

- **Windows:** unsigned until the owner supplies a real code-signing
  certificate. CI is ready: adding the repository secrets
  `CSC_LINK` (base64-encoded `.pfx` or a URL) and `CSC_KEY_PASSWORD`
  (or the `WIN_CSC_*` equivalents) makes electron-builder sign the
  installer/portable executable with SHA-256
  (`signAndEditExecutable`, `signtoolOptions.signingHashAlgorithms: ["sha256"]` in
  `desktop/package.json`). `forceCodeSigning` stays `false` so
  unsigned builds do not fail, and unsigned builds must always be
  described as unsigned (SmartScreen may warn). No certificate,
  password, or self-signed substitute is stored in the repository.
- **Linux:** AppImage/.deb/tar.gz are unsigned. CI always emits
  `SHA256SUMS`; if the owner configures a real GPG key as the
  `LINUX_GPG_PRIVATE_KEY` secret (plus `LINUX_GPG_PASSPHRASE`), CI
  also emits a detached signature `SHA256SUMS.asc`. Without the
  secret there is no signature and none is claimed.
- **Android:** the release APK is signed with the owner's Android
  release key outside CI; CI builds a debug APK only and labels it
  as such. No keystore or password is in the repository. Updates
  must keep using the same key.

## 5. Publishing

- Tag `vX.Y.Z`, publish the GitHub Release with the platform assets,
  `SHA256SUMS`, and release notes stating the honest signing status
  of each asset.
- Record in the changelog what was tested on real hardware and what
  was only simulated (see §1).
