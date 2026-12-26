# AgentForge Pro / Support Architecture

Owner: A.R.J · GitHub: https://github.com/ARJ-CODEX

## Principles

- Free is the complete current product. Every feature available today is free, needs no account, and needs no license key.
- Pro is a planned paid tier. Its extras exist only as entitlement definitions until A.R.J ships and sells them.
- Nothing is charged in this build. There is no Pro checkout or payment form, and none is invented. Voluntary support goes through the coffee icon in the app, which opens the official donate page (https://arj-donate.pages.dev).
- Copy is serious and factual. Unconfigured Pro options are labeled as not configured yet.

## Configuration placeholders

`SUPPORT_CONFIG` in `core.js` is the single place the owner fills in real values:

| Field | Current value | Owner action |
| --- | --- | --- |
| `owner` | `A.R.J` | None. |
| `githubUrl` | `https://github.com/ARJ-CODEX` | None. |
| `sponsorUrl` | Empty | Unused: voluntary support uses the coffee icon / official donate page (https://arj-donate.pages.dev). |
| `cryptoCheckoutUrl` | Empty | Choose a crypto payment provider, then set the real checkout URL. |
| `cryptoWallets` | Empty list | Publish only owner-controlled wallet addresses, with network labels, in an official release. |
| `licenseVerificationUrl` | Empty | Deploy a verification service (below), then set its HTTPS URL. |
| `supportUrl` | Empty | Publish a real support page if one is created. |

Do not enable a button while its value is empty. Do not copy wallet addresses or checkout links from any other source.

## Entitlements and feature flags

- `FEATURE_CATALOG` in `core.js` lists each feature with `id`, `tier` (`free` or `pro`), `availability` (`available` or `planned`), label, and description.
- `hasEntitlement(state, featureId)` returns `true` for every free feature, and for a Pro feature only when the saved license is `verified`, unexpired, and includes that feature.
- `entitlementsFor(state)` returns the full feature-flag map for rendering. `planStatus(state)` returns `free`, `pending-verification`, `pro`, or `expired`.
- New paid extras must be added to the catalog as `pro`/`planned` first, then gated with `hasEntitlement`. Existing free features must not be re-tiered silently.

## License-key state machine

Key format: `AF-PRO-XXXX-XXXX-XXXX-XXXX`, using an alphabet without `I`, `L`, `O`, `0`, or `1`. The final character is a checksum over the first 15 body characters.

States stored on the device (`state.support.license`):

1. `none` — no key saved. Free plan.
2. `pending-verification` — format and checksum are valid, but no verification service is configured. Pro stays locked.
3. `verified` — set only by a future verification flow. Pro entitlements in `features` unlock until `expiresAt`.
4. `expired` — a verified license passed `expiresAt`. Pro locks; Free is unaffected.

Rules:

- The checksum catches typing errors only. It is not proof of purchase and must never unlock Pro.
- Only a masked key (`AF-PRO-••••-••••-••••-AB23`) is stored. The full key is never persisted, logged, exported, or imported.
- Backup export resets license status; backup import strips it. A backup file can therefore never forge a verified license.
- Delete-all clears the saved license status. Removing the saved key returns the device to the Free plan state.
- Hostile stored state is normalized: unknown statuses, unmasked keys, unknown features, and out-of-range dates are discarded.

## Future verification service requirements

Before Pro can be sold, A.R.J needs a verification service that:

- Issues keys only after a real payment or sponsor confirmation through the chosen provider.
- Verifies keys server-side over HTTPS (or verifies a signed license token offline with a public key), with rate limiting and revocation support.
- Returns plan, entitled features, and expiry; the app then stores `verified` with those values.
- Never trusts client-side state, checksums, or backup files as proof of purchase.

Until that service exists, the honest state for every key is `pending-verification`.

## User interface

- **Pro / Support** is in the main menu, with an entry point in Settings showing the current plan.
- The page shows the current plan, the free feature list, planned Pro entitlements, license-key entry with clear validation messages, support guidance pointing to the coffee icon / official donate page with a safety warning, and the in-app guide link.
- Validation errors are announced with a live region, mark the field invalid, and return focus to the input. Back navigation and the guide remain available at all times.

A.R.J
