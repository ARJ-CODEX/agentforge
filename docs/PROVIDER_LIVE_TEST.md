# Provider live test harness

Owner: A.R.J · GitHub: https://github.com/ARJ-CODEX

Use `tools/provider-live-test.mjs` after adding providers securely. Keep the config file outside the repository. Put API keys in environment variables, never in the config, repository, chat, or logs.

The harness runs free providers first, uses tiny Eco prompts, checks model discovery where supported, prints Eco/Balanced/Deep/Max native-reasoning versus budget-fallback plans, then tests chat and streaming. Tool definitions are prepared but not executed by the harness; in AgentForge every tool call still needs explicit approval. Errors show kind, HTTP status, and Retry-After without printing secrets.

Example config entry:

```json
[{ "name": "Example", "presetId": "opencode-zen", "baseUrl": "https://opencode.ai/zen/v1", "model": "deepseek-v4.1-flash-free", "apiKeyEnv": "EXAMPLE_PROVIDER_KEY", "free": true }]
```

## Protocols and token limits

Config entries may include `protocol` with one of: `openai-chat-completions`, `openai-responses`, `anthropic-messages`, `google-generative-ai`, `openai-compatible`, or `ollama`. They may also include `contextTokens` and `maxOutputTokens` as numbers or shorthand strings such as `128k`, `1m`, and `8k`. The harness builds requests through the same AgentForge core adapters used by the app, so endpoint, auth, streaming shape, tool shape, usage parsing, error classification, and output field follow the selected protocol. Never put API keys in the config; use `apiKeyEnv` only.
