# AgentForge User Guide

AgentForge is a private AI agent workspace by A.R.J for Android, Windows, web, and PWA use.

## 1. First start
1. Open AgentForge.
2. Use **Demo / Connection Test** to explore safely without an API key. Demo output is a local test result, not real AI.
3. Open **Settings** and choose **Add provider** when you are ready to connect a real model.

## 2. Connect an AI provider
- **OpenAI-compatible API:** enter the provider base URL, API key, and model name.
- **Ollama:** enter your local or private-network Ollama address and model name.
- Public URLs must use HTTPS. Plain HTTP is accepted only for localhost or private-network addresses.
- API keys stay in the local app/browser profile and are excluded from exports. Use restricted keys and protect your unlocked device.

## 3. Agents and chat
- Create specialist agents with separate instructions and provider/model settings.
- Select an agent, start a conversation, and cancel a running response when needed. On first start, tap a starter example to fill the message box, or use **Connect a provider** to open Settings.
- Responses stream in as they are generated. Cancelling or an interruption keeps the partial response in the conversation, clearly marked.
- When tools are enabled for the agent, the model may request built-in or MCP tool calls during chat. Every call shows its arguments and needs your explicit approval; declining lets the model continue without the tool. Tools used are listed under the reply.
- If a provider rejects tool definitions or streaming, AgentForge retries without them and says so instead of failing silently.
- Conversation history is stored locally and bounded for performance.

## 4. Prompt library
- Save, edit, duplicate, delete, favorite, search, tag, and categorize prompts.
- Use variables and templates for reusable prompts.
- Drafts autosave. History, import, and export are available.
- Send a prompt to Chat, Create, or agent instructions with one tap.

## 5. Memory and knowledge
- Save important facts as memories; pin and tag them.
- Add documents to the local knowledge base and search relevant passages.
- Review stored information regularly and delete anything you no longer need.

## 6. Tasks and workflows
- Create tasks and repeatable multi-step workflows.
- Run one workflow at a time, review each result, and cancel safely when needed.
- Closing or cancelling work aborts active requests and clears timers.

## 7. Built-in tools and MCP
- Built-in tools include calculator, date/time, text transforms, memory and knowledge search, saving memory, creating tasks, and quick memory.
- In chat, the model can call built-in tools and tools from enabled MCP servers. Each call is shown with its arguments and requires explicit approval before it runs; the result is sent back to the provider.
- Remote MCP servers connect through Streamable HTTP.
- Review every tool call and approve it before execution. Approval is always required and cannot be disabled.
- Disabled MCP servers cannot connect or run tools until you enable them again.
- Desktop `stdio` MCP servers need a bridge that exposes them through Streamable HTTP; they cannot run directly inside Android or a browser sandbox.

## 8. Code Studio
- Open **Code Studio** from the main menu. Create a Web, Node, Python, or blank project, or import text files, a JSON bundle, a ZIP project, or a public GitHub repository.
- Use Explorer to filter folders/files, Quick Open (`Ctrl/Cmd+P`), tabs, line numbers, syntax preview, outline, snippets, and checkpoints.
- Drafts autosave locally for crash recovery. **Save** (`Ctrl/Cmd+S`) marks the saved version. Back asks Save/Discard/Stay only when unsaved drafts exist.
- Search and replace across the active file or whole project. Review the count and checkpoint before project-wide replacement.
- AI actions include Explain, Refactor, Fix bugs, Generate tests, and Review. Choose active-file, open-files, or capped whole-project context. Secret files are excluded and likely inline secrets are redacted.
- Refactor, fix, and test proposals appear as a diff. Nothing is applied until you choose **Apply proposal**; applying creates a checkpoint and an unsaved draft. Use Undo/Redo or restore a checkpoint if needed.
- If you edit the target file after a proposal is generated, the proposal becomes stale and applying is blocked. Reject it and run AI again so newer edits are never overwritten.
- Importing a GitHub repository that is already in Code Studio asks whether to replace the existing project or import a separate copy.
- Export a project as JSON or ZIP. Secret-like files are excluded. Import validates paths, sizes, binary content, and entry counts.
- The command planner suggests and risk-scores commands from project files. Browser and Android do not execute shell commands. Copy a command to your own terminal, or send it to a connected MCP tool only after explicit approval; output appears in the project log.
- Code Studio is not a full language-server IDE: it has no debugger, integrated terminal, semantic IntelliSense, or Git push. Use checkpoints and exports as backups.

## 9. Create studio
- Generate images, video jobs, audio, and written content through configured APIs.
- Use templates, negative prompts, size, aspect ratio, duration, voice, and format controls where supported.
- Track progress in the queue; cancel or retry jobs.
- Preview, play, inspect metadata, download, or export finished media.
- Generated media bytes are stored in IndexedDB on this device, not in the small local-storage workspace, so large images, audio, and video do not break workspace saving. Backups include the media.
- If a provider does not support a media type, AgentForge reports that honestly instead of creating fake output.

## 10. Backup and data safety
- Export a backup before major changes or device migration.
- Exports exclude API keys and MCP authorization headers. Secret-like files are excluded and known inline secret patterns in exported code are redacted; still review exports before sharing them.
- Settings shows the local workspace size and browser quota estimate. Generated media is stored separately in IndexedDB and is included in exported backups. Export a backup before large imports.
- Choose the dark or light theme in Settings. The choice is stored locally.
- Import only backups you trust; imported data is validated and capped.
- Delete local data from settings when you want a clean workspace.

## 11. Pro and support
- Open **Pro / Support** from the main menu. The Free plan includes every feature available today: agents, chat, memory, knowledge, prompts, Code Studio, Create, built-in tools, MCP, and backup. No account or license key is needed.
- Planned Pro extras are listed as entitlements only. They are not available or sold yet, and Pro will not remove current free features.
- If A.R.J gave you a license key, enter it under **License key** and choose **Check and save key**. The format is `AF-PRO-XXXX-XXXX-XXXX-XXXX`. AgentForge checks the format and checksum on this device; a valid format is saved as **pending verification** because license verification is not configured in this build yet. A format check alone never unlocks Pro.
- Only the masked key (for example `AF-PRO-••••-••••-••••-AB23`) is stored. The full key is not stored, exported, or imported. Use **Remove saved key** to delete the saved status; Free features stay available.
- Sponsor and crypto buttons are disabled placeholders. A.R.J has not published a sponsor link, checkout, or wallet address in this build. Never send crypto to an address claiming to represent AgentForge unless A.R.J publishes it in an official release.
- For help, read this guide or visit the official GitHub account: https://github.com/ARJ-CODEX

## 12. Navigation
- Use the menu, Back, and Close controls.
- Escape closes panels where supported.
- AgentForge asks before discarding unsaved information only when data could be lost.
- Menus, panels, and view changes animate smoothly. To reduce animation, open **Settings → Motion and animation** and choose **Reduced**, or keep **System** to follow your device reduced-motion setting. **Full** keeps animation even when the device requests reduced motion.

## 13. Troubleshooting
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
- **Update available:** when a new PWA version is ready, AgentForge asks before reloading. Code drafts are autosaved locally.

## 14. Platform notes
- Web/PWA works offline after the first successful load.
- Android cleartext and mixed content are enabled only so local/private-network HTTP providers (for example LAN Ollama) can connect; the app itself rejects plain HTTP to public hosts.
- Android release signing requires the owner's stable keystore.
- Windows builds are unsigned unless the owner supplies a code-signing certificate.

## License
Proprietary A.R.J License. All rights reserved. See `LICENSE`.

Owner: A.R.J · GitHub: https://github.com/ARJ-CODEX

A.R.J
