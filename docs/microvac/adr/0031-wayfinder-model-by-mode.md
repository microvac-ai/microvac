# 31. A task mode can impose the model its tasks run on

- Status: accepted
- Date: 2026-12-12
- Relates to: ADR 0016 (task routing), task modes (`docs/microvac/task-modes.md`), run settings (`docs/microvac/run-settings.md`)

## Context

A task runs on its assignee's model unless the task carries run settings. A Wayfinder retro (MON-1663) found 32 of 38 Grilling runs on Sonnet or Terra: the Grilling task went to whatever agent held the parent, and that agent's model followed. Grilling and mapping are the modes where the reasoning is the work; the model should follow the mode, not the agent.

Task routing (MON-1368) already picks run settings for a routed task, but only when it routes it, only from the company's allowlist, and only when no human set run settings. A task created with an assignee, or switched to Grilling later, never meets the router.

## Decision

- **Mode hook `runSettings`.** A mode may return `{ model, effort, provider }` for a task (`companyId`, `workMode`). The server writes them as native run settings, `assigneeAdapterOverrides.adapterConfig` with the keys task routing writes for an allowlist entry (`model`, `reasoningEffort`, `provider`), when a task is created in the mode or switched to it.
- **Run settings already on the task win.** A model or an effort already on the task (a human's choice, or task routing's) is never replaced. The mode's settings in turn count as run settings set on the task: the router does not ask its run settings question for it, and its apply step neither replaces nor drops run settings already on a task.
- **Kept across assignment.** Assigning an unassigned task, or moving it to another adapter, drops its run settings (they are keys of the previous adapter). A task whose mode imposes run settings gets the mode's back, so a Wayfinder task routed after creation keeps them.
- **Wayfinder setting `modelByMode`.** Mode id to `{ model, effort?, provider? }` or `null`, at instance level with a per-company override under `companies.<id>.modelByMode` that replaces the instance's entries one mode at a time (`null` turns a mode off for the company). Default: `wayfinder.grilling` and `wayfinder.map` on `claude-opus-5-5`, effort `high`, provider `anthropic`; Research, Plan and Delivery are left to the agent's model and task routing.

## Consequences

- The board chooses these settings in the plugin config, so they are not held against the company's model allowlist (which limits what agents pick). A Hermes agent whose `allowedModels` excludes the model runs on its next allowed model with a warning; an agent on an adapter that cannot run the model fails its runs, and the company turns the mode off or picks another model.
- Leaving a mode does not remove the run settings it set: they are then ordinary run settings on the task, which a human can change.
- Task routing's comment still names the agent's model when it routes a task that already has run settings; the run itself uses the task's.
