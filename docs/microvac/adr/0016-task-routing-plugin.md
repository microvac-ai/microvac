# 16. Task routing is a bundled Microvac plugin on the native decision model

- Status: accepted
- Date: 2026-12-03
- Amended by: ADR 0021 (reserved projects, project-aware routing, routing refusal)

## Context

Tasks created without an assignee (the `issue-defaults` plugin makes that the default) need an assignee, often a project, and sometimes a model other than the agent's own. On the reference instance this was done outside Microvac: a systemd timer polling the API every minute, a Python router calling OpenRouter's JEV with its own key file, a JSON file of 13 agent descriptions kept in sync by hand (it once routed to a retired agent), and `model:`/`effort:` labels rewritten into the Hermes command line by a wrapper script. Measured on that instance: 216 decisions, 152 applied, 64 below threshold (about 30 %), USD 0.049 in total.

Microvac already has the pieces this needs: a company **decision model** service (OpenRouter JEV or OpenAI, company key, budget, cost ledger), **run settings** per task, and an in-process plugin kernel with live events.

## Decision

- Task routing is a **bundled Microvac plugin** (`task-routing`), not an isolated Paperclip plugin: only in-process code can call the decision model service, and that service brings budget enforcement and cost accounting for free. It cannot be installed on upstream Paperclip.
- It routes **tasks created without an assignee**: assignee, project (root task without one; sub-tasks inherit their nearest ancestor's project without a decider call) and run settings (only when nobody set them). Assignment, project and run settings are written in one update, before the assignee's first run.
- **Trigger**: live events within seconds, plus a 10-minute sweep.
- **Decider** behind an interface; V1 implements the decision model only. An agent decider is a later implementation.
- **Routing cards** live in each agent's native `capabilities` field; candidates are the company's agents that can run (not paused, terminated or pending approval; agents in error stay candidates).
- **Model choice** picks from a per-company **model allowlist** (model + effort + "when to use"), with "keep the agent's model" always offered and chosen on hesitation. The agent's base model stays in its adapter config. Agents creating sub-tasks may set run settings only from the allowlist (422 otherwise); humans are not limited.
- **Hesitation policy** per company: fallback agent, or a decision card with the top three candidates (product default).
- **No routing rules** in V1 (label or keyword → agent). Task types, planned as their own plugin, will carry that need.
- Settings are **per company**, in the plugin's panel; `microvac.yml` only enables the plugin.
- Every applied decision leaves a short English comment on the task and an activity entry.

## Consequences

- One source of truth for agent descriptions; removing an agent removes its card.
- The decision model must be configured per company before routing works; until then routing stays idle and the sweep reports it.
- Run settings replace the label-and-wrapper mechanism; the wrapper keeps only its concurrency slots until a run concurrency plugin exists.
- Wayfinder requests lose their deterministic route to the chief of staff until the task types plugin lands; they go through the decider meanwhile.
- A new hook point is needed in the issue create/update path to enforce the allowlist on agent-set run settings.