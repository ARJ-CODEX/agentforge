# Bug Hunting and Heavy Testing Checklist

- [ ] Reproduce each suspected defect before calling it a bug; record input, environment, expected result, and actual result.
- [ ] Test malformed stored data, hostile imports, duplicate identifiers, boundary values, huge lists, quota failure, offline recovery, cancellation, and process death.
- [ ] Exercise primary workflows in a real browser or device shell at phone and desktop sizes; check console errors, overflow, focus, keyboard, Back, Close, and Escape.
- [ ] Stress rendering, search, import, export, timers, media, and long lists against explicit budgets.
- [ ] Fix root causes, add regression tests, rerun the full suite repeatedly, and report exact pass counts.
- [ ] Separate verified defects from hypotheses and device/signing limitations.
- [ ] Permissions reviewed
- [ ] Evidence recorded
- [ ] Limitations stated
