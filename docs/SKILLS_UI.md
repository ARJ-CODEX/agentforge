# Skills Section Design

## Navigation

Add **Skills** as a primary AgentForge section beside Agents, Prompts, Tools &
MCP, Code Studio, and Create. Keep the first screen immediately usable:
search, category, source filter, agent selector, and skill cards.

## Card content

- First-party A.R.J or External/community badge
- Name, description, category, version
- Source, license, and review status
- Requested permissions and tools
- Install, Review, Enable/Disable, Update, Uninstall actions

## Detail review

Before install or update, show full instructions summary, source URL, license,
version changes, permissions, tools, safety declaration, examples, and tests.
Permission increases require a fresh review and keep the skill disabled until
the user enables it again.

## State model

```json
{
  "version": 1,
  "installed": {"coding": {"manifest": {}, "instructions": "..."}},
  "globalEnabled": {"coding": false},
  "agentEnabled": {"agent-main": {"coding": true}},
  "activity": []
}
```

Per-agent boolean values override global defaults. Removing an agent removes
only that agent override map. Uninstall removes installed content and all
enablement references.

## Activation

At run start, load catalog metadata for installed skills, select enabled skills
for the agent, inject only matching full instructions, and record skill IDs and
versions in run activity. Do not inject every installed skill into every chat.

## Motion and usability

Use transform/opacity card entrances, pressed states, panel transitions,
loading/success/error feedback, focus return, Escape/Back/Close, and
reduced-motion support. Avoid layout thrashing and full-list rerenders during
search; debounce input and paginate large catalogs.
