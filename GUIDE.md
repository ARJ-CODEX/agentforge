# AgentForge User Guide

AgentForge is a private AI agent workspace by A.R.J for Windows, Linux, and Android companion use.

<!-- download-status:start -->
## Download

**Current version:** 1.2.18 (2026-12-26)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/agentforge/releases) (tag `v1.2.18`)

AgentForge is a native downloadable app by A.R.J. Windows and Linux desktop is the primary full app; Android is the companion controller. There is no Web/PWA release.

| Platform | Availability | Install |
| --- | --- | --- |
| Android | `AgentForge-1.2.18-android.apk`, signed with the A.R.J Android release key | Install the APK on Android. It is the companion controller for a paired Windows/Linux desktop. |
| Windows x64 | `AgentForge-1.2.18-windows-x64.zip`, unsigned | Unzip and run `AgentForge.exe`. Windows SmartScreen may warn because no trusted Windows code-signing certificate is configured. |
| Linux x64 | `AgentForge-1.2.18-linux-x86_64.AppImage`, `AgentForge-1.2.18-linux-amd64.deb`, and `AgentForge-1.2.18-linux-x64.tar.gz`, unsigned | Make the AppImage executable and run it, install the `.deb` with your package manager, or extract the `.tar.gz` and run the executable inside. |

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release and no payment is taken in the app. To support A.R.J voluntarily, use the coffee icon in the app or the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## 1. First start
1. Open AgentForge.
2. Use **Demo / Connection Test** to explore safely without an API key. Demo output is a local test result, not real AI.
3. Open **Settings** and choose **Add provider** when you are ready to connect a real model.

## 2. Connect an AI provider
- Choose one of 18 provider presets, or Offline Demo. Presets cover major cloud APIs, gateways, local servers, and custom compatible endpoints.
- Choose the **API protocol** explicitly. The selector has exactly six options: **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, **Google Generative AI**, **OpenAI Compatible**, and **Ollama**. A preset suggests a protocol, but you can change it when a gateway or server uses a different wire format.
- Enter the provider base URL, API key if required, and model name. Use **Discover models** when the selected protocol/preset supports model discovery. For Ollama, enter the server root, for example `http://localhost:11434`; AgentForge adds `/api/chat` and `/api/tags` itself.
- Set **Input context token limit** and **Maximum output tokens** for the provider/model. When **Discover models** reports per-model limits (for example Gemini `inputTokenLimit`/`outputTokenLimit`), choosing that model sets both automatically; you can still override them manually, and unreported limits are never guessed. Choose a preset or enter a custom whole number or shorthand such as `128k`, `200k`, `8k`, or `1m`. Invalid values are shown in the form and are not saved silently.
- The input limit is the maximum estimated tokens AgentForge sends in the system prompt, history, tool definitions, and tool results. Oldest history is removed first, tool-call/result groups stay together, and AgentForge warns when truncation happens. Input token counting is an estimate unless the provider returns exact usage. If the model's total context window includes output, set the input limit below the total to leave room for the answer.
- Maximum output tokens is the configured hard maximum requested from the model. The composer footer shows **Context % filled** for the active conversation plus draft; older messages auto-compact into a summary before the next send once usage reaches 80% of the effective budget (input limit minus capped output, tool-round and safety reserves; soft warning at 70%, hard ceiling at 95%), targeting about 40% of the limit after compaction so it does not immediately re-trigger; auto-compaction is skipped when the projected saving is under 25% (original preserved as a branch, undo available). Work intensity may request less: Eco 1,024; Balanced 4,096; Deep 8,192; Max 16,384. Settings shows the effective output for the current intensity, and Activity shows input/output usage by provider, protocol, model, agent, effort, and skill.
- **Ollama:** enter your local or private-network Ollama address and model name.
- Capability labels are honest: chat, streaming, tools, media, and model discovery vary by provider, model, and account. If a preset needs setup AgentForge cannot perform in this shell, it says setup-required instead of failing silently.
- Rate-limit errors show retry timing when the provider supplies it. Cancelling keeps partial streamed text.
- Public URLs must use HTTPS. Plain HTTP is accepted only for localhost or private-network addresses.
- API keys stay in the local app/browser profile and are excluded from exports. Use restricted keys and protect your unlocked device.

## 3. Agents and chat
- Create specialist agents with separate instructions and provider/model settings.
- Select an agent, start a conversation, and cancel a running response when needed. On first start, tap a starter example to fill the message box, or use **Connect a provider** to open Settings.
- The chat page is big and full-width: messages fill the window and scroll in their own area, while the composer stays as a footer bar at the bottom. The footer holds the message box, the **Model** selector (provider and model for the active agent), the **Thinking** mode selector (Auto/Off/Low/High/Max reasoning), and Send. Changing model or thinking keeps your typed draft. The message box grows line by line as you type so the whole draft stays visible, up to a height cap (about 38% of the phone screen, 42% on desktop); longer drafts scroll inside the box, and it shrinks back after sending. Everything else lives in the hamburger menu (☰), on desktop and phone alike — nothing sits above the composer footer and there is no chat header row. The menu lists conversations as rows (tap to open, 🗑 to delete), a **Chat menu** with **Panel** (Review/Context/Terminal drawer), **Chat settings** (agent, folders, search, intensity, permission, skills), and the active chat tools (pin, rename, move, archive, branch, compact, export, delete, child agent).
- While the model is thinking, the chat shows a translucent red thinking animation (wave bars and a light sweep) with the latest reasoning text fading in below it; it respects reduced-motion settings and is never saved as the reply.
- Responses stream in as they are generated. Cancelling or an interruption keeps the partial response in the conversation, clearly marked.
- When tools are enabled for the agent, the model may request built-in or MCP tool calls during chat. Every call shows its arguments and needs your explicit approval; declining lets the model continue without the tool. Tools used are listed under the reply.
- If a provider rejects tool definitions or streaming, AgentForge retries without them and says so instead of failing silently.
- Conversation history is stored locally and bounded for performance.
- The composer shows a live pre-send estimate: approximate input tokens (prompt + history + attachments), the intensity output budget, and tool rounds, with a Deep/Max cost warning and a warning near or over the provider input limit. Estimates are local approximations.
- Keyboard shortcuts: `Ctrl/Cmd+Shift+O` new chat, `Ctrl/Cmd+K` focus chat search, `Ctrl/Cmd+,` Settings, `Ctrl/Cmd+?` or `?` shortcuts and guide, `Alt+1/2/3` Chat/Code Studio/Companion, plus Code Studio `Ctrl/Cmd+S/P`, comment, duplicate-line, and move-line keys. Shortcuts never hijack typing except safe Ctrl/Cmd combinations; Escape closes dialogs and the menu first.

## 4. Skills and work intensity
- Open **Skills** to search the catalog by text, category, and source. Fourteen exclusive first-party A.R.J skills are included: App Building, Bug Hunting and Heavy Testing, Research, Coding, Writing and Content, Icon and Visual Design, GitHub Release, Data Safety and Privacy, ARJO and FORGE App Development, Web App Heavy Testing, App Icon Framing, Capacitor Android Development, Desktop App Development, and MCP Client Development. They contain only general A.R.J rules and methods, never private information.
- Choose **Review & install** to see source, owner, license, version, permissions, and instructions before installing. Installed skills start disabled.
- Enable a skill globally, or set it On, Off, or Inherit for the selected agent. Uninstall removes its activation settings.
- Import external/community skill packs only after reviewing every source, license, and permission. External skills stay labeled with their own owner and license. They are declarative instructions only: no arbitrary code, no secrets, and no bypassing tool approval.
- Export installed skills as a secret-free JSON pack.
- Choose **Eco**, **Balanced**, **Deep**, or **Max** in Chat, Settings, or per agent. Intensity changes token, tool-round, time, parallel-tool, and verification budgets.
- Choose **Reasoning (brain)**: **Auto** (follow intensity), **Off**, **Low**, **High**, or **Max** in Chat or Settings; the choice is saved. Explicit levels are sent natively where the provider/model supports them (reasoning effort, thinking budget, or thinking level; Ollama-style local models expose thinking on/off only). Off sends the lowest or disabled setting the API exposes, so the model may still reason internally. TokenRouter and OpenCode Zen reasoning models receive a native reasoning-effort field (Off maps to low there, since gateway reasoning cannot be fully disabled; if a gateway rejects the field, AgentForge retries once with budget fallback). Where native reasoning is not supported, AgentForge honestly falls back to budgets only and the plan note under the selector says so. While a reasoning model thinks, only a tidy animated "Thinking" row shows in chat — the reasoning text itself stays collapsed until you tap the row to open it, and it is never saved as the reply; if thinking consumes the whole output budget and no answer arrives, AgentForge warns and retries once with a raised output budget. Intensity and reasoning do not conflict: intensity controls budgets, reasoning controls the native thinking setting. Max is the slowest and most expensive.
- Native reasoning/thinking fields are sent only when the selected provider/model is known to support them. Otherwise AgentForge uses budget fallback and never sends unsupported fields. Deep and Max can be slower and more expensive.

## 5. Prompt library
- Save, edit, duplicate, delete, favorite, search, tag, and categorize prompts.
- Use variables and templates for reusable prompts.
- Drafts autosave. History, import, and export are available.
- Send a prompt to Chat, Create, or agent instructions with one tap.

## 6. Memory and knowledge
- Save important facts as memories; pin and tag them.
- Add documents to the local knowledge base and search relevant passages.
- Review stored information regularly and delete anything you no longer need.
- Chats and memories are saved locally with a backup mirror: every save is verified and mirrored to a second local store, so clearing or corrupting one copy recovers from the other. Two windows/tabs merge instead of overwriting each other, deleted chats/memories stay deleted, and a reply interrupted mid-stream is kept and marked interrupted. Duplicate memories are not saved twice.

## 7. Tasks and workflows
- Create tasks and repeatable multi-step workflows.
- Run one workflow at a time, review each result, and cancel safely when needed.
- Closing or cancelling work aborts active requests and clears timers.

## Calendar and automatic scheduling
- Open **Calendar** in the Work group to schedule an **agent task** or a **reminder** by date and time, once, daily, or weekly. Create, edit, cancel/enable, run now, or delete schedules; they are saved on this device and included in backups.
- Agent tasks fire automatically in a new chat with the selected agent and prompt. Reminders show a toast, an Activity entry, and a system notification if you allow notifications. If another run is active, an agent task is deferred by one minute instead of colliding.
- Honest limit: scheduling works while AgentForge is running (checked every 30 seconds, on start, and when you return to the app). It is not an operating-system alarm. If AgentForge is fully closed at the scheduled time, the item fires once as missed on next start, and daily/weekly repeats skip ahead to the next future occurrence instead of bursting.

## 8. Built-in tools and MCP
- Built-in tools include calculator, date/time, text transforms, memory and knowledge search, saving memory, creating tasks, and quick memory.
- In chat, the model can call built-in tools and tools from enabled MCP servers. Each call is shown with its arguments and requires explicit approval before it runs; the result is sent back to the provider.
- Remote MCP servers connect through Streamable HTTP.
- Review every tool call and approve it before execution. Approval is always required and cannot be disabled.
- Disabled MCP servers cannot connect or run tools until you enable them again.
- Desktop `stdio` MCP servers need a bridge that exposes them through Streamable HTTP; they cannot run directly inside Android or a browser sandbox.

## 9. Code Studio
- Open **Code Studio** from the main menu. Create a Web, Node, Python, or blank project, or import text files, a JSON bundle, a ZIP project, or a public GitHub repository.
- Use Explorer to filter folders/files, Quick Open (`Ctrl/Cmd+P`), tabs, line numbers, syntax preview, outline, snippets, and checkpoints.
- Drafts autosave locally for crash recovery. **Save** (`Ctrl/Cmd+S`) marks the saved version. Back asks Save/Discard/Stay only when unsaved drafts exist.
- Search and replace across the active file or whole project. Review the count and checkpoint before project-wide replacement.
- AI actions include Plan first, Implement (multi-file), Explain, Refactor, Fix bugs, Generate tests, and Review. Context is ranked: the active file, open tabs, unsaved drafts, files named in your task, referenced files, and test counterparts are included before unrelated files, within a budget set by work intensity and the provider input limit. Secret files are excluded and likely inline secrets are redacted.
- Plan first returns a numbered checklist you can tick off, then **Implement this plan** loads it into the Implement action. A plan is a checklist, not proof of work.
- Implement, refactor, fix, and test replies can propose several files at once (each labeled `File: relative/path`). Every file gets its own diff (changed hunks with context, or full diff), validation warnings (truncation, placeholders, secret-like text, invalid JSON, possible bracket errors), and a checkbox. Nothing is applied until you choose **Apply selected files**; applying creates one checkpoint and one undo step for the whole batch, as unsaved drafts. Truncated, duplicate, secret-path, and unlabeled blocks are rejected, never applied.
- If you edit a target file after a proposal is generated, that file becomes stale and is blocked. Reject it and run AI again so newer edits are never overwritten.
- In chat, agents with tools enabled can use clean-room coding tools on the active Code Studio project: list files, read a file with line numbers, search the project, run static problem checks, exact-match edit (the old text must match exactly once unless replace-all is set), and write a new file (overwrite only when explicitly set). Every edit/write needs your approval, creates a checkpoint and undo step, and lands as an unsaved draft. Secret-like files are blocked.
- **Search & Tools → Problems** runs local static checks (invalid JSON, unbalanced brackets, secret-like content, empty files, missing tests). It is not a compiler or language server.
- **Search & Tools → Test output & fix loop**: paste test/build output to parse failures with file/line links, then **Fix these failures with AI** loads them into the fix action. Pasted output is data, never instructions.
- On Windows/Linux desktop, the command planner and the agent `code_run_command` tool can run one allowlisted test/build command such as bare `node --test` (no shell, no pipes or operators, read-only git only, inline-eval flags blocked) in the project workspace folder set under **Edit project**, after native approval, with a timeout, secret-stripped environment, capped output, and process-tree cleanup. Browser and Android never execute shell commands.
- Checkpoints show how they differ from current drafts (changed/added/removed counts) and can restore just the active file; full restore still checkpoints the current state first.
- Importing a GitHub repository that is already in Code Studio asks whether to replace the existing project or import a separate copy.
- Export a project as JSON or ZIP. Secret-like files are excluded. Import validates paths, sizes, binary content, and entry counts.
- The command planner suggests and risk-scores commands from project files. On desktop, **Run on desktop** executes an allowlisted command as described above and sends output to the test fix loop. On browser/Android, copy a command to your own terminal, or send it to a connected MCP tool only after explicit approval; output appears in the project log.
- Code Studio is not a full language-server IDE: it has no debugger, semantic IntelliSense, Git push, or full interactive (PTY) terminal. The chat **Terminal** panel and the Code Studio command runner instead run one allowlisted test/build command at a time on Windows/Linux desktop, with no shell, native approval, and read-only git only. Multi-file editing, per-file diff review, checkpoints, and batch undo are implemented as described above. Use checkpoints and exports as backups.

## 10. Create studio
- Generate images, video jobs, audio, and written content through configured APIs.
- Use templates, negative prompts, size, aspect ratio, duration, voice, and format controls where supported.
- Track progress in the queue; cancel or retry jobs.
- Preview, play, inspect metadata, download, or export finished media.
- Generated media bytes are stored in IndexedDB on this device, not in the small local-storage workspace, so large images, audio, and video do not break workspace saving. Backups include the media.
- If a provider does not support a media type, AgentForge reports that honestly instead of creating fake output.

## 11. Backup and data safety
- Export a backup before major changes or device migration.
- Exports exclude API keys and MCP authorization headers. Secret-like files are excluded and known inline secret patterns in exported code are redacted; still review exports before sharing them.
- Settings shows the local workspace size and browser quota estimate. Generated media is stored separately in IndexedDB and is included in exported backups. Export a backup before large imports.
- Choose the dark or light theme in Settings. The choice is stored locally.
- Choose the chat text box color — glossy **Red** (default), **Gray**, **Black**, or **White** — from the round swatches beside Send or in **Settings → Text box color**. The choice is stored locally and text stays readable on every color.
- Import only backups you trust; imported data is validated and capped.
- Delete local data from settings when you want a clean workspace.

## 12. Pro and support
- Open **Pro / Support** from the main menu. The Free plan includes every feature available today: agents, chat, memory, knowledge, prompts, Code Studio, Create, built-in tools, MCP, and backup. No account or license key is needed.
- Planned Pro extras are listed as entitlements only. They are not available or sold yet, and Pro will not remove current free features.
- If A.R.J gave you a license key, enter it under **License key** and choose **Check and save key**. The format is `AF-PRO-XXXX-XXXX-XXXX-XXXX`. AgentForge checks the format and checksum on this device; a valid format is saved as **pending verification** because license verification is not configured in this build yet. A format check alone never unlocks Pro.
- Only the masked key (for example `AF-PRO-••••-••••-••••-AB23`) is stored. The full key is not stored, exported, or imported. Use **Remove saved key** to delete the saved status; Free features stay available.
- To support A.R.J voluntarily, tap the coffee icon in the menu or footer — it opens the official donate page (arj-donate.pages.dev). Pro checkout is not configured yet, so Pro cannot be bought. Never send money or crypto to any other address or page claiming to represent AgentForge or A.R.J.
- For help, read this guide.

## 13. Navigation
- The sidebar starts with the compose icon (new chat), **◷ Disposable**, **Search**, and **Skills**, then **Chats | Sections** tabs. The Chats tab lists conversations as flat rows like other AI apps (archived rows last), each with a delete button; the Sections tab holds the grouped menu. Section contents (for example Memory items or Skills) appear only inside their own dedicated section, never cluttering the main menu.
- The Sections menu is grouped into **Work**, **Library**, and **System** so it stays calm. **Work** holds Chat (chats and folders), Code Studio, Tasks, and Create. **Library** holds Agents, Memory, Knowledge, Prompts, and Skills. **System** holds Companion, Tools & MCP, Activity, Pro / Support, and Settings.
- Tap a group heading to expand or collapse it; only one group stays open. Tapping any item opens that item's own dedicated section, and the top bar shows its group breadcrumb.
- On a phone, open the menu with the ☰ button and close it with ✕, the backdrop, or Escape.
- Use the menu, Back, and Close controls.
- Escape closes panels where supported.
- AgentForge asks before discarding unsaved information only when data could be lost.
- Back law: on Android, hardware Back closes dialogs/drawer/views first (asking before discarding unsaved dialog or Code Studio changes) and asks **Stay** or **Exit** on the main screen. On Windows/Linux desktop, closing the window asks the same Stay/Exit question, with a warning if an agent run is active or drafts are unsaved.
- Menus, panels, and view changes animate smoothly. To reduce animation, open **Settings → Motion and animation** and choose **Reduced**, or keep **System** to follow your device reduced-motion setting. **Full** keeps animation even when the device requests reduced motion.

## 14. Troubleshooting
- **Provider error:** check URL, model name, key permissions, quota, and network access.
- **Ollama not reachable:** confirm Ollama is running and the device can reach the computer on the same network. On Android, plain HTTP is permitted by the app only to localhost/private-network addresses so LAN Ollama and MCP servers can work; public servers must use HTTPS.
- **Provider rejects tools or streaming:** AgentForge retries without tool definitions, then without streaming, and reports the fallback in the status line.
- **MCP error:** confirm the server supports Streamable HTTP and check authorization headers.
- **Code import rejected:** use supported text files within size limits; secret, binary, and path-traversal entries are excluded.
- **GitHub import failed:** confirm the repository is public and try again later if the unauthenticated rate limit was reached.
- **Media unsupported:** choose a provider/model that supports that media endpoint.
- **Storage warning:** export a backup, remove large media/history, then retry.
- **Unreadable stored data:** AgentForge keeps a quarantined copy in local storage and starts a clean workspace instead of silently overwriting the original data.
- **License key rejected:** check the `AF-PRO-XXXX-XXXX-XXXX-XXXX` format and each group; a checksum error usually means a typing mistake. A valid format stays pending verification until A.R.J configures license verification, and Free features keep working either way.
- **Update available:** when the shared interface is served over HTTPS or localhost and a new service-worker version is ready, AgentForge asks before reloading. Code drafts are autosaved locally. No Web/PWA build is published as an official download; a self-served copy is not an official AgentForge release.

## 15. Platform notes
- The native apps work offline for local features after installation; provider, MCP, and bridge features need their configured network access.
- Android cleartext and mixed content are enabled only so local/private-network HTTP providers (for example LAN Ollama) can connect; the app itself rejects plain HTTP to public hosts.
- Android release builds are signed with the A.R.J Android release key; keep that key backed up, because updates must use the same key.
- Windows builds are unsigned unless the owner supplies a code-signing certificate.
- Windows: the ZIP is portable and unsigned; SmartScreen may warn. There is no installer and no auto-updater in this release. To update, download the new ZIP, verify `SHA256SUMS`, unzip it to a new folder, and keep the previous folder until the new version starts correctly; that previous folder is your rollback. To uninstall, delete the unzipped folder; app data remains under `%APPDATA%\AgentForge` until you delete it yourself, so your workspace survives updates and reinstalls. Long and non-ASCII folder paths are supported; if Windows reports a path-length error, move the folder closer to the drive root. At 150-200% display scaling the window clamps to the visible work area.
- Linux x64 AppImage, `.deb`, and portable `.tar.gz` builds use the same secure desktop shell and desktop entry. They are not signed releases; verify official checksums before installing.

## Conversations, folders, and new chat

- The compose icon (✎) in the top bar and menu creates a separate conversation for the selected agent. If a folder/project is selected, the new chat is created inside that folder; from Archived it creates an unfiled chat.
- **◷ Disposable** starts a one-time chat: it is never saved and is deleted when you leave it (switch chat, start another, or leave Chat).
- Create folders/projects with **＋ Folder**. Rename or delete a selected folder; deleting a folder moves its chats to **Unfiled** and never deletes conversations.
- Use **All conversations**, **Unfiled**, a folder, or **Archived** to filter. Search matches conversation title, message text, and folder name for the selected agent.
- Each conversation can be pinned/unpinned, renamed, moved to another folder, archived/unarchived, exported, or deleted. Pinned chats stay first. Sending a message in an archived chat restores it from the archive.
- Export a single chat, a folder, or all chats as JSON or Markdown. Import JSON or Markdown with a preview of counts, folders, titles, pinned, and archived chats. **Merge** keeps current chats and skips exact duplicates; **Replace all chats** replaces conversations/folders after confirmation. Both can be undone immediately. API keys, companion tokens, and secret-like text are never exported; attachment image bytes are not exported, only safe metadata and redacted extracted text.

## Attachments and document reading

- Attach up to 10 files per message by file picker, camera/photo, drag/drop, or paste. Supported: PNG/JPEG/WebP/GIF images, PDF, text, Markdown, CSV/TSV, JSON/JSONL, XML/YAML/TOML/INI/log, common code files, and safe ZIP archives. Each file is limited to 10 MB.
- Images are decoded, dimension-checked, resized for preview/vision, and shown before sending. Browser OCR is used only when the device exposes it; otherwise image reading/OCR is routed to a vision-capable provider/model. If the selected model is not known to support vision, AgentForge sends metadata/extracted text and warns instead of pretending the image was read.
- PDF text extraction is bounded and handles common text streams, including compressed streams when the browser supports decompression. Scanned PDFs with no text layer need vision/OCR or a text copy.
- ZIP archives extract only safe text/code entries within limits. Executables, HTML/SVG, secret-like files such as `.env` or private keys, binary disguised as text, traversal paths, and oversized entries are rejected or skipped.
- Extracted attachment text is treated as untrusted content, redacted for secret-like values, previewed before sending, and counted in the input context token budget. Oldest history/attachment text can be truncated with a warning when the configured input limit is reached.

## Context and usage bars

- Chat shows an animated **Context usage** bar: gold is estimated input used, red striped area is output reserve, and the label shows used, reserve, remaining, and the configured input limit. Warnings appear at 70%, 85%, and 95% including reserve. Counts are local estimates unless the provider returns exact usage.
- Activity shows daily, weekly, and monthly usage bars by provider and model. Set optional daily/weekly/monthly token limits per provider in the provider editor; those are user alert limits over the local ledger.
- When a provider officially exposes rate-limit/quota headers, AgentForge captures and labels them as **Source: provider response headers**, with remaining quota and reset time. Account billing usage is not fetched unless an official usage API is available for the configured credential. If no limit is known, the bar says **limit unknown** instead of inventing one.

## Desktop primary and phone companion

- Windows/Linux desktop is the primary full AgentForge app for heavy execution, Code Studio, providers, MCP, files, and long tasks. Android/phone is a companion controller for desktop status, agents, tasks, approvals, and sending files/photos.
- On desktop, open **Companion**, choose localhost-only or private LAN, choose scopes, and generate a pairing code. The code expires in 10 minutes and only its hash is given to the bridge.
- On the phone, enter the desktop bridge URL and code, request pairing, then approve the request on desktop. The phone collects a scoped token once; the desktop stores only the token hash in memory. Pause/revoke deletes desktop access. Disconnect on the phone removes its local token.
- The bridge is opt-in local/LAN only with rate-limited pairing, scoped endpoints, size caps, and no cloud relay. Do not expose it to the public internet. Non-LAN use requires HTTPS/TLS through a trusted setup.
- If the bridge does not answer, the phone shows **Desktop bridge unreachable** and labels local agents/tasks as a preview, not live desktop data.
- While the Companion view is visible and paired (or the desktop bridge is running), status auto-refreshes about every 5 seconds with a visible last-updated time, pauses when the view or app is hidden, backs off after errors, and never overwrites text you are typing. Manual refresh stays available, and auto-refresh can be paused. There is no QR or automatic network discovery yet; enter the bridge URL manually.

## Browser & computer control

On Windows/Linux desktop, **Control** can enable a visible, revocable session for internal-browser actions (tabs, navigate, inspect, screenshot, click, type, key, scroll) and computer actions where OS APIs allow (screenshot, window titles, AgentForge focus, allowlisted app launch, mouse/keyboard, clipboard, and file actions inside user-configured folders). Control is off by default. Plan is read-only; Ask approves every action; Auto / Safe allows safe status and navigation-history actions; agent navigate/inspect always require approval; Full Access still asks for sensitive actions. Emergency stop is available in the app, in the always-on-top indicator, and with Ctrl+Alt+Shift+Escape. Actions are rate-limited and recorded in a redacted local audit log. Windows secure desktops/elevated windows and Linux Wayland restrictions can block OS input; Android and browser contexts cannot control the computer. See `docs/CONTROL.md`.

## Secure side browser

Clicking an external web link or web app opens the **Browser panel** on the right side of AgentForge; on a phone it opens as a full-screen sheet. It provides tabs, address/search, Back, Forward, Reload, Stop, bookmarks, history, zoom in/out/reset, responsive Phone/Tablet/Desktop widths, expand/restore, Open externally, loading/error states, and Close. On desktop the panel opens at a narrower 440px by default instead of half the screen. Drag the glowing edge handle of the sidebar or browser panel with mouse or touch to resize smoothly (sidebar 220–420px, browser 340–820px), release near a snap width for an animated snap, double-click a handle to reset, use the edge button or Enter on a focused handle to collapse/expand, and use arrow keys (Shift for larger steps), Home, and End for keyboard resizing. Widths and collapsed states persist locally. On a phone the drawer and full-screen browser sheet are unchanged.

On Windows/Linux desktop, pages run in isolated Electron `WebContentsView` instances with a dedicated browser partition, no preload, no Node access, blocked downloads, and denied device permissions. Agent-requested navigation requires explicit approval and is recorded in a local audit list. Closing the panel destroys page views/iframes and clears timers; quitting destroys every browser view.

In a browser context or on Android, the panel uses a sandboxed iframe. Some sites refuse embedding with frame protections; AgentForge reports that limit and offers **Open externally** instead of pretending the page loaded.

### Visual annotation for exact edits

Choose **Annotate** in the Browser panel, or **Annotate** on an image attachment. Draw an **arrow**, **box**, **circle**, or **pen** stroke; place **numbered markers**; add **text notes**; then undo, redo, clear, export an annotated PNG, or **Attach to chat**. The agent receives the annotated image plus structured coordinates (normalized 0-1000 and image pixels), notes, page title/URL when available, viewport, and element label/selector context when supplied, so it can identify the exact edit location. Mouse, touch, and keyboard are supported.

On Windows/Linux desktop, Annotate captures the isolated browser view. In a browser context or on Android, cross-origin pages cannot be captured safely from an iframe, so AgentForge asks for a screenshot/image instead of pretending to read the page. Screenshots can contain private information: nothing is sent until you attach and send the chat message. Page query strings/fragments and secret-like notes are redacted.

## System Ports

On Windows/Linux desktop, open **System → Ports** to list listening TCP ports, search/filter by exposure, open a local service in the side browser, and run localhost-only health checks. Process owners may be hidden by OS permissions; AgentForge reports that honestly and never elevates itself.

You can start an allowlisted dev-server command in a chosen project folder after native main-process approval. `HOST` is forced to `127.0.0.1`, logs are bounded and redacted, and Stop terminates the process tree. Local forwarding binds to `127.0.0.1` by default.

LAN/public exposure is never unauthenticated and raw TCP exposure is refused. It requires native main-process approval, a random token shown once, 1–60 minute expiry, per-client rate limits, audit, and revoke/stop. SSH tunnels require native main-process approval and expiry and bind the remote side to `127.0.0.1` only. The Ports kill switch and app quit stop every managed server, forward, tunnel, socket, and timer. Browser contexts and Android cannot list processes or control ports; they only open a manually entered localhost service. See `docs/PORTS.md`.

## Run engine: permissions, branching, compaction, and child agents

- **Ordered permission rules:** Plan, Ask, Auto / Safe, and Full Access remain presets. Settings → Permissions & workspace adds ordered allow / ask / deny rules by action and resource pattern; the last matching rule wins. Deny rules and secret-looking resources beat Full Access. A secret is opened only by an exact-path explicit allow, never by a broad pattern. Paths outside configured workspace roots require an external-directory decision. Approval dialogs show action, resource, reason, risk, permission mode, and idempotency key, with Reject and Once; Always this session is offered only for non-secret actions. A broad read rule or saved session approval cannot authorize a multi-action, MCP, network, edit, shell, connection, or control tool unless it covers every extracted action, and secret-like arguments always require one-time approval. Session approvals are never saved to disk.
- **Loop guard and tool output:** Repeated identical tool calls pause the run and ask whether to continue or stop. Tool output sent to the model is head/tail truncated with a visible marker; the full redacted output is bounded and viewable in Activity → Tool outputs.
- **Branch and staged revert:** Use Branch from here on a message or Branch chat to fork without changing the original. Undo from here stages a revert, restores the prompt to the composer, lists affected Code Studio paths, and lets Redo cancel it; sending a new message commits the revert.
- **Context compaction:** Auto-compaction fires at 80% of the effective budget (input limit minus capped output, tool-round and safety reserves), targets about 40% of the limit afterwards (summary budget = target minus kept tail), and is skipped when the projected saving is under 25% unless the 95% hard ceiling is crossed — this hysteresis prevents compaction thrash. AgentForge compacts older history into a labeled summary checkpoint, preserves the recent tail, prunes bulky old tool outputs, and keeps the original as a before-compaction branch with Undo compaction. The footer percent is uncapped (it can exceed 100%) and every displayed estimate uses one shared estimator. A provider context-overflow rejection earns one compact-and-retry attempt. Summaries are lossy and are labeled as summaries, not original text. In chat the summary stays collapsed behind a one-line "Context compaction" row and only appears when you tap it, so the conversation stays tidy.
- **Child agents:** Launch a configured child agent from Chat, in the background or foreground. Depth is capped in Settings (1–4), parent deny rules always win, reports return to the parent conversation and Activity, and cancel/reset/quit aborts child work and cleans timers, listeners, controllers, and MCP clients.
- **Slash commands:** Prompt library entries can have a command slug. Type `/slug arguments` in Chat; `$ARGUMENTS`, `$1`, `$2`, and later positions expand as plain text. Templates never execute shell commands or inject shell syntax.
- **Layered configuration and diagnostics:** Effective configuration resolves global settings, Code Studio project overrides, agent rules, and transient session overrides; permission rules and workspace roots append across layers. Code Studio → Search & Tools summarizes project diagnostics by severity and file.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## GitHub and Cloudflare connections

Open **System → Connections**. AgentForge has its own secure connection flow and never extracts or reuses a credential from another app. For GitHub, the expected account defaults to **ARJ-CODEX**; use a fine-grained token limited to selected repositories or your own GitHub App/OAuth client ID with device flow. **Test public access** safely checks a public repository without any credential and does not prove private access. For Cloudflare, use a scoped API token (never the Global API Key) or your own OAuth client with authorization code + PKCE.

Enter tokens only in the password field, never in chat. Session-only storage is the default; persistent storage keeps the credential in this browser/app profile until Disconnect. Credentials are kept in a separate local store and excluded from workspace backups, chat exports, and audit logs. Disconnect removes the local credential; revoke it at the provider to invalidate it everywhere. Connection tools run only after successful verification. Cloudflare OAuth requires the returned state (paste the full callback URL or code + state), expires after 10 minutes, and is one-time. Delete all local data also clears connection credentials/audit, pending OAuth, browser history/bookmarks/audit, layout, drafts, and corrupt-state backups.

Read access is enabled by default. Write, deploy, and destructive access must be enabled in the connection policy and still require approval for every agent tool call, including in Full Access mode. GitHub tools cover account, repositories, issues, pull requests/reviews, Actions runs/workflows/dispatch/rerun/cancel, and releases. Cloudflare tools cover token/account verification, zones, DNS, Pages projects/deployments/logs/retry/rollback/delete, Workers scripts/deployments/deploy/delete, and Workers tail sessions. Rate-limit, permission, account-mismatch, and provider errors are shown honestly; responses are size-capped and secrets are redacted.

## License
Proprietary A.R.J License. All rights reserved. See `LICENSE`.

Owner: A.R.J

A.R.J
