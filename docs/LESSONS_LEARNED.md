# Lessons Learned

## Product decisions

- Free premium features are useful only when they remain reliable. Unsupported provider capabilities are shown honestly instead of being simulated.
- Demo media is labeled as local test media. Placeholder output must never be presented as real AI generation.
- Remote MCP over Streamable HTTP fits Android, web, and Windows. Local stdio MCP servers need a bridge because mobile and browser sandboxes cannot launch arbitrary desktop subprocesses.
- A single dependency-free web core keeps Android, Windows, web, and PWA behavior consistent and reduces bundle size.

## Lifecycle rule

No app may leave zombie processes or orphaned work. AgentForge therefore:

- Aborts in-flight AI, MCP, workflow, provider-test, and media requests on cancel or close.
- Closes MCP clients after each connection or tool call.
- Clears save and toast timers during cleanup.
- Revokes object URLs during cleanup.
- Prevents duplicate chat/workflow/MCP runs and duplicate media jobs.
- Uses a single-instance Electron shell and terminates tracked child processes with SIGTERM, then SIGKILL after a bounded wait.
- Saves state when the page is hidden and cancels active work on page hide.

## Optimization rule

Every app must be optimized. AgentForge uses:

- No runtime framework, CDN, or background polling.
- Debounced search and storage writes.
- Pagination for large memory, knowledge, activity, job, and gallery lists.
- Bounded conversations, messages, memories, documents, tasks, workflows, MCP servers, media jobs, media assets, and activity.
- Lazy-loaded gallery images and metadata-only audio/video preload.
- Transform and opacity animations with reduced-motion support.
- A tested core bundle budget below 180 KB for HTML, CSS, core logic, and UI logic.

## Bugs found during development

- Media gallery capping originally sliced before invalid assets were filtered, allowing hostile entries to consume gallery capacity. Normalization now filters first within a bounded scan, then applies the gallery cap.
- Icon drop shadow expanded artwork outside the brand frame and into the launcher crop area. The shadow was removed so black remains only inside the gold frame and the complete frame stays in the safe zone.

## Prompt library

Prompt storage is local and works offline. Generation still uses configured APIs or MCP endpoints. Prompt drafts autosave locally, imports receive fresh IDs, invalid prompts are removed, and large libraries are capped and paginated.

## Testing

Tests cover hostile stored/imported data, secret exclusion, URL policy, calculator safety, memory and document search, SSE parsing, MCP JSON and SSE responses, MCP cancellation, media capability states, hostile media URLs, media response validation, large galleries, desktop security settings, workflow files, icon declarations, and bundle size.

## User guide and distinct experience

- Keep the complete guide both in GitHub (`GUIDE.md`) and inside the app.
- Give each app a distinct menu/animation character when needed so apps do not feel repetitive.
- Record approved rules and lessons learned, then reuse them in later apps.

## Code Studio

- Depth matters more than feature-count theater: AI edits require diff review, checkpoints, undo, and an explicit Save boundary.
- Draft autosave and saved content are separate states. This gives crash recovery without pretending every keystroke is a committed save.
- Import is a trust boundary. Validate paths, sizes, counts, binary content, and secret-like files before data reaches storage or AI context.
- Browser/Android command execution must not be simulated. Plan and risk-score locally; execute only through an approved MCP server or the user's own terminal.
- A dependency-free editor keeps CSP, offline behavior, bundle size, and platform consistency, but it is not a language-server IDE and must be described honestly.
- Large-project performance needs caps and pagination in explorer, search, syntax preview, outline, and diff rendering.

## Deep bug-hunt lessons

- A modal that opens a confirmation must stack, not replace. Replacing the underlying form destroyed MCP results and unsaved edits.
- Normalization helpers need one shared ID set per collection; a fresh set per item preserves duplicate IDs.
- Timeouts must cover reading the response body, not only receiving headers, and size caps must be enforced while streaming.
- AI proposals need provenance: project ID, target path, and exact base content. Without it, Apply can overwrite newer edits or write into another project.
- Manifest and precache declarations must match real files. Declaring an SVG as PNG and precaching a 351 KB embedded-PNG SVG broke install metadata and startup performance.
- Approval settings for tool execution are a safety invariant, not a preference. Disabled servers must also be enforced at every call site.
- Delete-all and import are lifecycle boundaries: cancel every run type and invalidate stale async completions with an epoch counter.
- Corrupt local data must be quarantined before starting clean; silently falling back to defaults turns recoverable corruption into data loss.
- ZIP import must verify CRC and bounds and cap inflation while streaming; declared sizes can lie.
- Test the packaged layout, not only the repository layout: missing `guide.js` in the desktop file list and copying the whole repo into Android were invisible in web testing.
