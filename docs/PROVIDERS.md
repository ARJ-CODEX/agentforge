# Provider Registry and Adapters

Functional provider names appear only as configuration labels in settings and
technical documentation. They are not credits or endorsements.

## Adapter families

| Family | Use |
|---|---|
| `openai-chat` | Compatible chat, streaming, tools, embeddings, media where supported |
| `anthropic-messages` | Content-block messages and tool results |
| `gemini-generate-content` | Content parts, function declarations, embeddings |
| `azure-openai` | Deployment/resource-aware compatible endpoints |
| `bedrock-converse` | Unified converse and converse-stream shapes |
| `cohere-chat` | Native chat, streaming events, tools, embeddings |

Presets cover major cloud providers, gateways, local servers, and a custom
compatible endpoint. See `providers/provider-registry.json`.

## Normalized contract

Every adapter returns text, tool calls with stable IDs and JSON argument text,
finish reason, usage when available, and model identifier when available.
Streaming adapters emit text deltas, tool-call fragments, usage, errors, and a
terminal event. Cancellation preserves partial text and closes the response
reader.

## Auth and secrets

- User keys stay in the local app profile and are excluded from exports.
- Public endpoints require HTTPS; plain HTTP is limited to localhost/private
  network local servers.
- Credential-bearing URLs are rejected.
- Cloud IAM signing may require a desktop/native helper or user-provided
  gateway because browser storage of long-lived cloud secrets is high risk.
- Model discovery is optional and capability claims are verified at runtime.

## Errors and retries

Normalize auth, not-found, validation, timeout, conflict, rate-limit, and
provider errors. Respect retry-after, cap retries, use jitter, never retry
non-idempotent media/payment actions automatically, and redact secret-like text.

## Honest limits

Tool calling, structured output, vision, embeddings, image, audio, and video
vary by provider, model, account, region, and deployment. AgentForge must show
setup-required or unsupported states instead of simulating success.

## API protocols and token limits

The provider editor has exactly six API protocol options: **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, **Google Generative AI**, **OpenAI Compatible**, and **Ollama**.

| Protocol | Endpoint | Auth | Output field | Streaming | Tools | Usage |
|---|---|---|---|---|---|---|
| OpenAI Chat Completions | `POST /chat/completions` | Bearer, or Azure `api-key` | `max_completion_tokens` | SSE with `stream_options.include_usage` | Nested function tools | `prompt_tokens`, `completion_tokens`, reasoning/cached details |
| OpenAI Responses | `POST /responses` | Bearer, or Azure `api-key` | `max_output_tokens` | Typed Responses SSE events | Flat function tools, `function_call_output` | `input_tokens`, `output_tokens`, reasoning/cached details |
| Anthropic Messages | `POST /messages` | `x-api-key` + `anthropic-version` | `max_tokens` | Named SSE content-block events | `tool_use` / `tool_result`, `input_schema` | Input + cache creation/read, output/thinking |
| Google Generative AI | `POST /models/{model}:generateContent` or `:streamGenerateContent?alt=sse` | `x-goog-api-key` | `generationConfig.maxOutputTokens` | SSE partial responses | `functionDeclarations`, `functionCall`, `functionResponse`, preserved `thoughtSignature` | `usageMetadata` prompt/candidate/thought/cached/total |
| OpenAI Compatible | `POST /chat/completions` | Bearer if key present | `max_tokens` | SSE with usage request | Nested function tools | OpenAI-style usage when returned |
| Ollama | `POST /api/chat` | Optional Bearer | `options.num_predict`, input `options.num_ctx` | NDJSON | Native messages/tools, object arguments | `prompt_eval_count`, `eval_count` |

Each provider/model has an **Input context token limit** and **Maximum output tokens**, with presets and custom shorthand such as `128k` or `1m`. On model discovery/selection both are auto-set from per-model limits the endpoint reports (Gemini `inputTokenLimit`/`outputTokenLimit`, Anthropic `max_input_tokens`/`max_tokens`, OpenRouter `context_length` + `top_provider.max_completion_tokens`, Groq `context_window`/`max_completion_tokens`, Mistral `max_context_length`, vLLM `max_model_len`, Ollama context length); unreported limits keep their manual value. Input enforcement estimates system prompt, history, tool definitions, tool results, and attachment extracted text; oldest history is removed first, tool-call/result groups stay together, and a warning is shown. Effective output is the lower of the configured maximum and the work-intensity cap (Eco 1,024; Balanced 4,096; Deep 8,192; Max 16,384). Thinking/reasoning budgets never raise output above the effective maximum. No temperature or Top-P UI is provided and sampling fields are not sent.

Vision attachments are sent only when the provider/model is known to support vision; otherwise metadata/extracted text is sent with a warning. Rate-limit/quota headers are captured when officially exposed and labeled by source in Activity; otherwise user-configured daily/weekly/monthly limits and the local ledger are used, with unknown limits labeled honestly.
