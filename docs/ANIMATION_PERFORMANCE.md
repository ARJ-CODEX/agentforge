# Animation and Performance Audit

Owner: A.R.J. AgentForge is a FORGE application by A.R.J.

## The law

Clicks, menus, panels, transitions, loading, success, and error feedback are
animated as much as possible, smoothly and without lag or jank, and reduced
motion is always respected.

## Audit findings (before this pass)

1. The view entrance animation was attached to the persistent `<main>`
   element, so it ran once at startup and never on navigation.
2. Modals, toasts, the mobile drawer backdrop, and the guide vanished
   instantly on close; only entrances were animated.
3. Every chat message and Pro/Support feature row re-animated on every
   re-render, so opening a long conversation animated hundreds of nodes.
4. Layout/paint properties were animated: progress bar `width`, skip-link
   `top`, and button `filter`. Sticky bars used large `backdrop-filter`
   blur, which repaints on every scroll frame on touch devices.
5. Streaming wrote to the DOM and read `scrollHeight` on every token chunk,
   forcing layout per chunk. The composer wrote the draft to localStorage
   on every keystroke.
6. The code editor split the whole document several times and rebuilt the
   line-number gutter on every keystroke; the syntax preview tokenized up
   to 200,000 characters into 5,000 spans in one task.
7. Navigation buttons were rebuilt on every render (over 100 call sites).
8. There was no in-app motion preference; only the OS setting was honored.
9. Bug found by screenshot: the drawer backdrop (`z-index:35`) sat above
   the sidebar (`z-index:30`), dimming the mobile menu and blocking taps
   on its buttons.

## Fixes

- Direction-aware view transitions on real navigation only (forward/back),
  with the first 18 cards/rows staggered. In-place re-renders (typing,
  saving, streaming) stay still so lists never flash under the user.
- Animated exits for modal, drawer backdrop, toast, and guide; focus
  returns immediately, the node is removed after the exit, and reduced
  motion removes it instantly. Toast stack is capped at four.
- Only newly arrived chat messages animate; history renders still.
- All keyframes animate `transform`/`opacity` only (enforced by tests).
  Progress uses `scaleX`; the skip link uses `translateY`; no `filter`,
  `width`, `top`, or `box-shadow` transitions remain.
- Success/error/info toasts get an animated status icon; loading buttons
  get a spinner with `aria-busy`; streaming shows a blinking caret;
  progress bars shimmer; nav has a sliding active indicator; inputs,
  checkboxes, pills, summaries, and details content all respond.
- `content-visibility:auto` on messages, list items, feature rows, code
  files, diff lines, grid cards, and code preview/outline cards so
  off-screen work is skipped. Backdrop blur is removed on touch/small
  screens in favor of near-opaque surfaces; hover lifts are disabled on
  touch so they cannot stick.
- Streaming DOM writes and autoscroll are coalesced to one animation
  frame and only autoscroll when the user is near the bottom.
- Composer draft writes are debounced (flushed on blur/send).
- Code editor: line counting without document splits, gutter repaint only
  when the line count changes, passive scroll sync, syntax preview capped
  at 40,000 characters / 1,500 spans and refreshed in idle time after a
  700 ms autosave debounce.
- Navigation is built once; renders only update `aria-current`.
- Settings gains **Motion and animation**: System (follow device), Full,
  or Reduced. The choice is stored locally, normalized in `core.js`, and
  honored by CSS and by JavaScript exit timing. An explicit Full choice
  overrides the OS setting; Reduced and the OS setting (in System mode)
  disable non-essential motion.
- Sidebar stacking fixed (`z-index:40`, above the backdrop, below
  modals); mobile sidebar background is opaque; toasts clear the Guide
  button.

## Measurements

Real Chromium (headless shell, software rendering, shared CPU) with a
seeded heavy workspace: 200-message conversation, 120 memories, and a
6,000-line / 320,000-character code file. Absolute numbers are pessimistic
compared with a real GPU device; compare structure and long tasks.

| Check | Before | After |
| --- | --- | --- |
| View entrance on navigation | none (startup only) | `view-enter` every navigation |
| Modal close | instant removal | animated exit, gone by 400 ms |
| Drawer backdrop close | instant hide | fade-out, then hidden |
| Mobile nav tap hit test | blocked by backdrop | hits the nav button |
| Code Studio DOM nodes | 5,472 | 1,973 |
| Code Studio open | 2,292 ms | 382–669 ms |
| Nav switches (11 views) | 196–1,128 ms | 16–413 ms |
| Memory search typing long tasks | 6 tasks, 461 ms total | 0–1 tasks, 0–61 ms total |
| Demo chat send long tasks | 2 tasks, 322 ms total | 0 tasks |
| Typing in 320k-char file | ~670 ms/key, 67 long tasks | ~163–190 ms/key, max task 421 ms |
| Motion setting in Settings | absent | System / Full / Reduced |
| Reduced-motion emulation | durations ~0 | durations ~0 (verified) |

Typing in a 320,000-character plain textarea remains paint-bound in
software rendering; the input handler itself is a few milliseconds. The
remaining cost is the browser laying out and painting the huge text
surface, which a real device GPU handles far faster.

Screenshots: `screenshot-motion-desktop-chat.png`,
`screenshot-motion-desktop-toast.png`, `screenshot-motion-desktop-code.png`,
`screenshot-motion-desktop-settings.png`,
`screenshot-motion-mobile-drawer.png`, `screenshot-motion-mobile-view.png`.

## Bundle

Core shell is 334,190 bytes raw (budget 336,000) and about 87 KB gzipped.
The budget was raised from 330,000 for the motion layer and motion
setting; see the bundle test comment.

A.R.J
