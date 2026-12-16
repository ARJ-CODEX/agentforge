# AgentForge User Guide

AgentForge is a private AI agent workspace by A.R.J for Android, Windows, web, and PWA use.

## 1. First start
1. Open AgentForge.
2. Use **Demo / Connection Test** to explore safely without an API key. Demo output is a local test result, not real AI.
3. Open **Providers** when you are ready to connect a real model.

## 2. Connect an AI provider
- **OpenAI-compatible API:** enter the provider base URL, API key, and model name.
- **Ollama:** enter your local or private-network Ollama address and model name.
- Public URLs must use HTTPS. Plain HTTP is accepted only for localhost or private-network addresses.
- API keys stay in the local app/browser profile and are excluded from exports. Use restricted keys and protect your unlocked device.

## 3. Agents and chat
- Create specialist agents with separate instructions and provider/model settings.
- Select an agent, start a conversation, and cancel a running response when needed.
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
- Built-in tools include calculator, date/time, text transforms, and quick memory.
- Remote MCP servers connect through Streamable HTTP.
- Review every MCP tool call and approve it before execution.
- Desktop `stdio` MCP servers need a bridge that exposes them through Streamable HTTP; they cannot run directly inside Android or a browser sandbox.

## 8. Create studio
- Generate images, video jobs, audio, and written content through configured APIs.
- Use templates, negative prompts, size, aspect ratio, duration, voice, and format controls where supported.
- Track progress in the queue; cancel or retry jobs.
- Preview, play, inspect metadata, download, or export finished media.
- If a provider does not support a media type, AgentForge reports that honestly instead of creating fake output.

## 9. Backup and data safety
- Export a backup before major changes or device migration.
- Exports exclude API keys and MCP authorization headers.
- Import only backups you trust; imported data is validated and capped.
- Delete local data from settings when you want a clean workspace.

## 10. Navigation
- Use the menu, Back, and Close controls.
- Escape closes panels where supported.
- AgentForge asks before discarding unsaved information only when data could be lost.

## 11. Troubleshooting
- **Provider error:** check URL, model name, key permissions, quota, and network access.
- **Ollama not reachable:** confirm Ollama is running and the device can reach the computer on the same network.
- **MCP error:** confirm the server supports Streamable HTTP and check authorization headers.
- **Media unsupported:** choose a provider/model that supports that media endpoint.
- **Storage warning:** export a backup, remove large media/history, then retry.

## 12. Platform notes
- Web/PWA works offline after the first successful load.
- Android release signing requires the owner's stable keystore.
- Windows builds are unsigned unless the owner supplies a code-signing certificate.

## License
Proprietary A.R.J License. All rights reserved. See `LICENSE`.

A.R.J
