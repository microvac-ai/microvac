# Task modes and the Wayfinder plugin

Decisions: grill of 2026-12-04 (notes `~/.hermes/handoffs/microvac-reprise-grill-notes.md`), ADR 0018. Terms: GLOSSARY (Task mode, Base mode, Mode hook, Wayfinder plugin, Wayfinder task, Grilling task, Map, Child assignment).

## Behaviour

| Piece | Decision |
| --- | --- |
| Mode registry | Kernel service. Core modes `standard`, `ask`, `planning`, `skill_test` are registered by the core; a plugin registers `{ id, label, baseMode, skill?, hooks? }`. Ids are namespaced (`wayfinder.grilling`). |
| `workMode` | Becomes an open string validated against the registry of the company's active plugins (422 for an unknown or inactive mode). Upstream enum kept for the core values. |
| Base-mode resolver | `resolveBaseMode(workMode)`: one function; every upstream check `workMode === "planning"/"ask"` calls it. That is the only edit to upstream files (hook point rule). Unknown mode (plugin removed) resolves to `standard`. |
| Mode hooks | Named hook points a plugin mode may fill: prompt section of the task markdown, run liveness, end-of-run handling, plan review. Unfilled hooks fall back to the base mode. |
| Skill | A mode's skill is attached to every run of a task in that mode, whatever the agent. |
| Creation | The new-task dialog shows a mode picker: core modes plus the modes of active plugins. Agents can create tasks in any registered mode through the API. |
| Display | A mode badge in task lists and on the task page (core modes keep their current display). |
| Plugin disabled | Tasks stay readable and behave as their base mode; their mode can no longer be chosen for new tasks. |

## Wayfinder plugin

Official, bundled, **off by default**. Follows Matt Pocock's skills `wayfinder` and `grill-with-docs`.

| Mode | Base | Skill | Does |
| --- | --- | --- | --- |
| Wayfinder (`wayfinder.map`) | standard | `wayfinder` | Maps an initiative and creates children in the modes below; keeps the map up to date. |
| Grilling (`wayfinder.grilling`) | ask | `grill-with-docs` | Asks the human in batches of question cards; writes GLOSSARY, ADRs and specs into the repo as answers come; ends with a plan document validated by the core plan card. |
| Research (`wayfinder.research`) | standard | — | Spike or investigation, result as a document on the task. |
| Plan | core `planning` | — | Core Plan mode unchanged: plan document plus plan validation card. |
| Delivery (`wayfinder.delivery`) | standard | — | Implementation. |

- **Map tab** on a Wayfinder task: children grouped by mode, open questions (pending cards of its Grilling children), the plan, progress. Children also show their mode badge in the normal sub-task list. A mode declares a tab with `tab: { label }`; the task side panel offers it in its launcher (hook point in `TaskSidePanel`) and renders the `microvac.task-mode-tab` slot (`MICROVAC_TASK_MODE_TAB_SLOT`) with a `TaskModeTabContext` (task, mode, task links). The Map is the plugin's client face (`./client`, built by `build:client`), which renders only on `wayfinder.map` tasks.
- **Child assignment** (plugin setting, per company): `parent` (the Wayfinder task's agent, default), `none` (left unassigned, task routing's decider assigns them, ADR 0016), `perMode` (a fixed agent per mode).
- **Model by mode** (plugin setting `modelByMode`, per company, ADR 0031): mode id to `{ model, effort, provider }`, put as run settings on a task created in, or switched to, that mode unless the task already has run settings. Default: Grilling and Wayfinder on `claude-opus-5-5`, effort `high`, provider `anthropic`; the other modes follow the agent's model and task routing. A company override (`companies.<id>.modelByMode`) replaces the instance's entries one mode at a time, `null` turning a mode off. Filled through the `runSettings` mode hook.
- Enabling: package `packages/microvac-wayfinder` (`@microvac/plugin-wayfinder`), bundled with the server, not in the default `microvac.yml`; add `- id: wayfinder` / `name: "@microvac/plugin-wayfinder"` to turn it on. Child assignment applies to a sub-task created without assignee under a Wayfinder task (the `childAssignee` mode hook in issue creation); an explicit assignee always wins. Grilling fills the prompt, liveness (asking is progress) and plan review hooks.
- Existing tasks keep their `wayfinder:*` labels; no migration. The company-os skill `wayfinder-paperclip` switches to modes when the plugin is active.

## Delivery order

One PR to `rc` per step:

1. Mode registry + base-mode resolver in the ~25 upstream checks + open `workMode` validation. No visible change.
2. Mode picker in the new-task dialog, mode badge, per-mode skill attached to runs.
3. Mode hooks (named hook points, base-mode fallback).
4. Wayfinder plugin: modes, child assignment setting, off by default.
5. Map tab.
6. company-os: `wayfinder-paperclip` uses modes when the plugin is active (separate repo, separate PR).

## Acceptance

- Unit tests for the registry, the resolver (core, plugin, unknown mode) and validation (422).
- A Grilling task posts question cards like an Ask task and its plan goes through the core plan card.
- Disabling the plugin leaves its tasks working as their base mode.
- Dark-mode screenshots, desktop and mobile, of the mode picker and the Map tab.
