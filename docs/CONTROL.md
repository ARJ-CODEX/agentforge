# Browser & computer control

Owner: A.R.J · GitHub: https://github.com/ARJ-CODEX

AgentForge Desktop on Windows and Linux can control its internal browser and, where the operating system allows, the computer. Control is **disabled by default** and starts only when the user enables a session in **Control**.

## Permission modes

- **Plan** — read-only status, capabilities, and browser tab list. No control actions.
- **Ask** — approve every control action.
- **Auto / Safe** — safe status and navigation-history actions may run; agent navigate/inspect, changing, and sensitive actions ask.
- **Full Access** — ordinary actions may run; sensitive actions still require per-action approval.

Sensitive actions include agent browser navigate/inspect, screenshots, browser click/type/key, computer mouse/keyboard, clipboard read/write, app launch, AgentForge focus, file list/read/write/open, window titles, tab close, and opening externally. Approval is confirmed only in a native main-process dialog; the renderer cannot approve its own request. Secret-like text is blocked from automated typing, clipboard write, and file write. Clipboard or file reads containing secret-like text are blocked.

## Browser control

Agent tools `browser_control` and the Control section support status, tabs, navigate, back, forward, reload, stop, inspect visible text/links, screenshot, click, type, key, scroll, close tab, and open externally. Pages remain isolated Electron views with no Node access, blocked downloads, and denied device permissions. Arbitrary JavaScript is not exposed.

Screenshots are shown in the Control section. Image bytes are not sent to the AI provider by the tool result; the model receives dimensions, byte size, and SHA-256 metadata.

## Computer control

Agent tool `computer_control` supports capabilities, screen screenshot, window titles, AgentForge focus, allowlisted app launch, mouse move/click/scroll, key, type, clipboard read/write, and scoped file list/read/write/open.

File actions work only inside absolute folders the user adds in Control. Secret-looking paths, symlink escapes, binary reads, and files over the size cap are blocked. Writes are atomic through a temporary file in the same folder.

## Indicator, emergency stop, audit

While a session is enabled, AgentForge shows a visible control indicator in the app and an always-on-top desktop indicator. Stop immediately with the **Emergency stop** button or **Ctrl+Alt+Shift+Escape**. Emergency stop disables the session and terminates tracked helper processes. Quitting AgentForge also disposes control and destroys browser views.

Actions are rate-limited, run one at a time, and recorded in a redacted local audit log capped at 500 entries. Typed text, clipboard contents, file contents, and secrets are not recorded.

## Platform limits

- Windows lock screen, UAC, secure desktop, credential dialogs, and elevated windows can block synthetic input. AgentForge does not bypass them.
- Windows OS input uses a fixed PowerShell helper (`SendKeys` / `mouse_event`) with shell-free process spawning and allowlisted keys. Text is passed through an environment variable, never interpolated into a script.
- Linux X11 OS input uses `xdotool` if installed. Wayland compositors deliberately restrict synthetic input and capture; `wtype`/`ydotool` and portal consent may be required, and some actions will report unsupported.
- Electron does not expose focusing arbitrary external windows. AgentForge offers AgentForge focus, window-title listing, and allowlisted app launch instead of pretending otherwise.
- Android and browser contexts cannot control the computer. They show the Control section with an unavailable state. No Web/PWA build is published as an official download.

Agent `navigate` and `inspect` are sensitive in every mode, including Auto / Safe and Full Access. If control status cannot be confirmed or the mode is invalid/corrupt, execution fails closed. Approval requests are rate-limited and confirmed in the native main-process dialog. Queued actions re-check the session generation before running, so emergency stop, disable, or reconfiguration invalidates queued work. If the visible indicator or emergency-stop shortcut cannot be established, control stays disabled.
