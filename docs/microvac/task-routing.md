# Task routing

Bundled Microvac plugin `task-routing` (package `packages/microvac-task-routing`, `@microvac/plugin-task-routing`). Decision record: ADR 0016. Terms: `GLOSSARY.md` (Task routing, Decider, Routing card, Model allowlist, Hesitation, Sweep).

## Eligible task

- status `todo`, no assignee (agent or user);
- not a routine execution (`originKind = routine_execution`);
- no `no-auto-route` label (the one opt-out kept from the previous router);
- `backlog` tasks are never routed.

A task an instance user un-assigns becomes eligible again; the agent just removed is excluded from its candidates.

## Trigger

1. **Event path**: subscribe to company live events (`subscribeAllCompanyLiveEvents`, as `server/src/microvac/push/notifier.ts` does); on a task created or moved to `todo` without assignee, route it.
2. **Sweep**: every 10 minutes, route eligible tasks the event path missed (restart, decider failure).
3. Concurrency: one routing in flight per task; a task assigned meanwhile is skipped.

## What is decided

| Question | Options | When asked | On hesitation |
| --- | --- | --- | --- |
| Assignee | candidate agents (see below) | always | hesitation policy |
| Project | non-archived company projects + "no matching project" | root task without project | no project |
| Run settings | model allowlist entries + "keep the agent's model" | no run settings set by a human | keep the agent's model |

- Sub-tasks without project inherit their nearest ancestor's project, without a decider call.
- A root task already assigned but without project gets only the project question, tried once.
- Candidates: the company's agents except paused, terminated or pending approval. Agents in error stay candidates.
- Routing card per candidate: name, title, `capabilities` field.
- Thresholds per company, defaults: top probability ≥ 0.70 **and** margin over the second ≥ 0.15.
- All answers are applied in **one** issue update (assignee, project, `assigneeAdapterOverrides`) so the assignee wakes with them.

## Decider

Interface `Decider.decide(task, candidates, projects, allowlist) → answers | hesitation | failure`.

- V1: `DecisionModelDecider` on `decisionModelService` with a feature `defineDecisionFeature("tasks.route", { background: true })`, one call per task, questions as `choice`. Request ≤ 32 KB (service limit): routing cards are truncated (cap per card) to stay under it.
- Failure (not configured, budget, timeout, invalid answer) is **not** hesitation: the task is left as is and the sweep retries. Refusals and invalid answers never become assignments.
- Later: an agent decider (out of scope).

## Hesitation policy (per company)

- `fallback-agent`: assign to the configured agent.
- `decision-card` (product default): leave the task unassigned and post a decision card on it offering the top three candidates; answering assigns.

## Model allowlist (per company)

Entries `{ model, effort, whenToUse }`. "Keep the agent's model" is always offered. The agent's base model is its adapter config.

- Agents creating or updating a task may set run settings only from the allowlist: anything else answers **422** listing the allowed entries. Needs a hook point in the issue create/update path.
- Humans are never limited by the allowlist.

## Trace

- Short **English** comment on the task, e.g. `Routed to Takumi (96 %, next: Kael 3 %) · project Tsuzuri · Sonnet 5 · medium`. Translation comes later with i18n.
- Activity entry `task_routing.applied` / `task_routing.hesitated` / `task_routing.failed`.
- Cost: Activity › Costs › Decisions (decision model ledger).

## Settings

- `microvac.yml`: entry `task-routing` (on/off only).
- Per company, in the plugin's panel (Settings › Plugins › Task routing, company selector): enabled, thresholds, hesitation policy (+ fallback agent), model allowlist, project routing on/off.

## Reference instance (MON) values

- Hesitation: `fallback-agent` = Haruki - Chief of Staff.
- Allowlist: Sonnet 5·low (mechanical), Sonnet 5·medium (standard), Sonnet 5·high (hard), Opus 5.5·medium and Opus 5.5·high (architecture, hard debugging, security). Codex is never in it.
- Agents keep `claude-sonnet-5` as base model; `reasoningEffort: medium` added to each agent's adapter config (it came from the wrapper until now).
- Routing cards: migrated from `company-os/config/jev-routing.json` `recipients` into each agent's `capabilities`.
- Decision model: OpenRouter connection entered by the admin in Company Settings › Connections.

## Unproven assumptions

| Assumption | Why it matters | Blocks |
| --- | --- | --- |
| Live events carry task creation / status / assignee changes with enough data to decide eligibility | event path | trigger |
| A server-side caller can update assignee + project + `assigneeAdapterOverrides` in one write and the wake fires after it | model applied on the first run | apply step |
| `decisionModelService` accepts a background feature with system context for this company | no human actor at routing time | decider |
| A plugin can post a decision card (`ask_user_questions`) without an agent identity and react to its answer | product-default hesitation policy | hesitation `decision-card` |
| An existing storage fits per-company settings and per-task exclusions without a migration | Microvac avoids migrations | settings, un-assign exclusion |
| 13 routing cards + task fit in 32 KB | service limit | decider |

## Out of scope (later topics)

- **Run concurrency plugin**: instance-wide and per-provider limits on parallel agent runs (replaces the wrapper's slots). Next grill.
- **Task types plugin** (open `workMode`, Wayfinder as a task type). Grill after concurrency.
- **i18n** of system texts.
- Agent decider.
