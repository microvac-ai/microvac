# 13. Daneel: Microvac configures itself on request through generic config tools

- Status: accepted
- Date: 2026-12-02
- Amends: ADR 0007 (settings screen saves now go through the configuration journal)

## Context

The instance admin wants to ask an LLM for a change ("turn on push for agent failures", "install that plugin", "switch issue defaults to the primary agent") and have Microvac apply it, the way Hermes configures itself with `hermes config set`, skills and cron.

What exists (measured 2026-12-02 on `rc`):

- Upstream's Board Concierge (`server/src/routes/board-chat.ts`) spawns `claude -p --model sonnet --dangerously-skip-permissions` outside the agent system: no adapter choice, no budget, a 2-minute cut-off, `local_trusted` only. Its prompt, `skills/paperclip-board/SKILL.md`, never mentions Microvac plugins or instance settings. Because the server starts it without agent-run markers, it reaches the API as the implicit local board, with every right.
- Microvac plugins already describe their config: `GET /api/microvac/plugins` returns each schema with field descriptions; `PUT /api/microvac/plugins/:id/config` validates and hot-reloads. Instance settings and the ~50 experimental flags have no server-side descriptions (their labels live in the UI).
- Agents are refused on every instance-admin route (`assertInstanceAdmin` → `assertBoard`). Agent permission grants exist but are per company, while plugins and instance settings are instance-wide.
- The activity log records which keys changed, never values: nothing can be undone from it.

Alternatives considered: keep the Board Concierge and extend its skill (outside the agent system, unlimited rights); give the config skill to any agent (a skill carries knowledge, not rights); one MCP tool per setting (grows with every plugin); raw REST calls guided by a skill (no single place to enforce risk rules).

## Decision

- **Daneel** is a built-in agent (registry key `daneel`), one per company, provisioned like `briefs` or `learning`: it runs through any adapter (Hermes by default), with budget, run settings and history like other agents. You talk to it in agent chat or assign it an issue. Its registry entry comes from a Microvac plugin through a hook point; upstream's registry is not edited. Upstream's Conference Room chat is turned off (experimental flag), not rewritten.
- **Configuration catalog.** One server-side catalog lists every key an LLM may touch: Microvac plugin configs (from their schemas), instance settings, experimental flags, and the instance startup file (`config.json`). Each key has a description and a risk class. A plugin may ship a short skill (`microvac.skill` in its `package.json`) that the catalog returns with its keys. Company data (agents, projects, routines, skills, connectors) stays out of the catalog: Daneel changes it through the existing company APIs and permissions.
- **Config tools.** Three generic actions over the catalog, plus undo: describe, read, set, undo change N. They are one server service exposed twice: as tools for Daneel's runs and on Microvac's MCP server for outside assistants (Hermes). Every write (UI, Daneel, MCP) goes through the same service.
- **Configure Microvac** is a new instance-wide permission: the right to use the config tools. Daneel holds it by default; the instance admin grants it to other agents, and the config skill is attached with it. Granting it is a human action in the UI, never a config tool.
- **Configuration journal.** Every write to instance settings, plugin configs and `config.json` is a numbered entry with before and after values (secret values excluded, only "set/cleared"). Undo restores the before value and is itself a journal entry. Company-level history stays where it is (agent config revisions already roll back).
- **Code changes are never made by Daneel.** A request that needs code becomes an issue in the Microvac project, unassigned unless the Daneel plugin's `codeChangeAssignee` names an agent.

## Consequences

- Plugin authors get LLM-configurability for free by writing schema descriptions; a missing description degrades the answers, not the access.
- Instance settings need a server-side descriptor file kept in step with the UI labels; a new upstream flag shows up in the catalog without a description until someone writes one.
- The catalog and journal intercept upstream settings routes through hook points; an upstream route that writes settings without the hook bypasses the journal.
- Risk rules and their enforcement are in ADR 0014.
- 2026-12-02, slice 1: the configuration journal is a private JSON file next to `microvac.yml` (`microvac-config-journal.json`, mode 0600, last 5000 entries, numbers never reused), like the push store, not a database table: the fork adds no table to the upstream schema. The upstream instance settings routes reach it through two hook points (`instance-settings/general-write`, `instance-settings/experimental-write`), which proves the slice 1 assumption.
- 2026-12-03, slice 3: the hook point on the built-in agent registry is not possible with hook calls only. Upstream reads its registry (`DEFINITIONS` in `server/src/services/built-in-agents.ts`) synchronously at import and in synchronous helpers, while `applyHook` is asynchronous; a hook would mean rewriting upstream functions, which the fork's guardrails forbid. The simplest alternative keeps the decision's intent: the in-process plugin `cordis:microvac/daneel` (a default entry of `microvac.yml`, like push notifications) records each company's Daneel in a private file next to `microvac.yml` (`microvac-daneel.json`, mode 0600) and makes that agent an implicit holder of Configure Microvac. Daneel itself is a regular company agent, hired through the upstream agent lifecycle with the Daneel skill as its `AGENTS.md`, so it keeps budget, run settings, history and any adapter. A human instance admin adds it from Settings > Plugins > Guardrails (`POST /api/microvac/daneel/companies/:companyId/provision`); adding it turns the Conference Room chat off through the journal. The registry is not agent metadata, so an agent able to edit metadata cannot become Daneel. The plugin settings are `codeChangeAssignee` (agent id or exact name) and `defaultAdapterType` (`hermes_local`). The Blocked page's "Report to agent" uses the Blocked plugin's `reportToAgentId` when set, otherwise the company's Daneel.
- 2026-12-16 (MON-1839, parent MON-1837): the in-process plugin moves out of the kernel into the bundled package `@microvac/plugin-daneel`, a default `microvac.yml` entry like `@microvac/plugin-task-routing`, so it gets its own on/off row in Settings > Plugins instead of being inseparable from the kernel. The registry (`microvac-daneel.json`) is unchanged: it still cannot take a hook point, so the kernel keeps a `daneelPort` Cordis service (`server/src/microvac/daneel/port.ts`), mounted unconditionally like the task routing and sales ports, holding the registry and exposing `activate(config)`/the implicit Configure Microvac grant to whichever plugin build injects `daneelPort`. Turning the plugin off disables Daneel (the registry's holder grant is revoked, `DaneelService.status()` reports `enabled: false`) without touching the registry file, so turning it back on restores the same recorded agent and its data.
