# Coding Checklist

- [ ] Read the existing code and tests before editing; preserve user data and public behavior unless change is requested.
- [ ] Make the smallest coherent change, validate untrusted input, and avoid unsafe HTML, shell, path, and deserialization patterns.
- [ ] Keep secrets out of code, logs, exports, prompts, and test fixtures.
- [ ] Add or update tests for success, failure, boundary, hostile, and cancellation paths.
- [ ] Review the diff for accidental scope, generated files, credentials, and unrelated formatting.
- [ ] Report exact tests run and any unverified platform behavior.
- [ ] Permissions reviewed
- [ ] Evidence recorded
- [ ] Limitations stated
