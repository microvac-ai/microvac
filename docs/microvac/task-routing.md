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

## Assumptions checked

All six held; none needed an alternative.

| Assumption | Result |
| --- | --- |
| Live events carry task creation / status / assignee changes with enough data to decide eligibility | Held, partly: `activity.logged` carries the action and the changed fields (`issue.created`, `issue.updated` with `status` / `assignee*` keys). The router uses it as a trigger only and rereads the task. Answered cards come as `issue.thread_interaction_answered` with `interactionId`. |
| A server-side caller can update assignee + project + `assigneeAdapterOverrides` in one write and the wake fires after it | Held: one `issueService.update`, then `queueIssueAssignmentWakeup` (`port.ts` `apply`). Covered by `port.db.test.ts`. |
| `decisionModelService` accepts a background feature with system context for this company | Held: feature `tasks.route` (`background: true`), actor `{ type: "system" }`; the connection is chosen with `sponsoredBackground`. The company's decision model settings must allow background use, else every routing is `unavailable` (`background_disabled`) and waits for the sweep. |
| A plugin can post a decision card (`ask_user_questions`) without an agent identity and react to its answer | Held: posted with a system actor (`systemId: "task-routing"`), as onboarding does; idempotency key `task-routing:<task>:<invocation>`. |
| An existing storage fits per-company settings and per-task exclusions without a migration | Held: settings in `microvac-task-routing.json` next to `microvac.yml` (like the push store); the excluded agent is read from the activity log (last `issue.updated` that cleared the assignee). |
| 13 routing cards + task fit in 32 KB | Held: cards are capped (2000 characters, then shrunk) so the request stays under 32 KB; tested with 20 cards of 5000 characters. |

## Code

- `packages/microvac-task-routing`: rules (`routing.js`), loop (`router.js`), allowlist hook (`allowlist.js`), host face (`index.js`), settings panel (`client.tsx`).
- `server/src/microvac/task-routing/`: the `taskRoutingPort` service the plugin injects (`port.ts`), the settings store and the `GET/PUT /api/companies/:companyId/microvac/task-routing` routes (reading: company access; writing: board users who manage AI connections).
- `server/src/microvac/run-settings-policy.ts`: the `issue.runSettings.check` hook point, called on task create, child create and update when an agent sets run settings.

## Reserved projects and routing refusal (ADR 0021)

- **Reserved projects**: per-agent list edited on the agent page, next to the routing card. Empty = any project.
- **Candidates**: for a task with a project, drop agents whose reserved projects exclude it. Tasks without a project keep every agent.
- **Decider state**: when the task has a project, send its name and description; the assignee instruction says the project is authoritative.
- **Consistency**: for a task without a project, keep one call; an answer pairing a project with an agent reserved elsewhere is a hesitation.
- **Agents assigning**: create, child create and update by an agent that would assign a reserved agent outside its projects answer **422** with the agent's reserved projects (same hook point as the model allowlist). Humans are never limited.
- **Routing refusal**: the wake of a routed task tells the agent to unassign itself with a short comment and start nothing when the task is outside its routing card. The router re-routes without every agent that refused; the second refusal on the same task is a hesitation.
- **Setting**: per company, "Reserved projects" on by default in the task routing panel.
- **Trace**: activity `task_routing.hesitated` with reason `inconsistent_project` or `refused_twice`.

### Unproven assumptions

| Assumption | Why it matters | Blocks |
| --- | --- | --- |
| The agent page can host a Microvac field next to `capabilities` (plugin slot or core field) | where reserved projects are edited and stored | storage choice, UI |
| The routed task's wake prompt can carry an extra instruction from the plugin for every adapter | routing refusal | refusal instruction |
| Unassignments by the assignee after `task_routing.applied` are readable from the activity log | refusal counter | hesitation after 2 refusals |

### Reference instance (MON)

- Kael - Lead Dev Nefald and Noa - Product Manager Nefald: reserved projects = Nefald.
- Kael's routing card: "Plugins" made explicit as "Minecraft (Java) plugins".

## Out of scope (later topics)

- ~~**Run concurrency plugin**: instance-wide and per-provider limits on parallel agent runs (replaces the wrapper's slots). Next grill.~~ Built in the core instead, without a grill (MON-1176, `server/src/services/heartbeat/instance-run-slots.ts`): runs wait in Microvac for an instance slot or a shared Hermes profile. It stays in the core (decision of 2026-12-04).
- **Task types plugin**: decided 2026-12-04 as plugin task modes, see `task-modes.md` (ADR 0018).
- **i18n**: decided 2026-12-04 for the whole UI, see `i18n.md` (ADR 0020). Text agents write stays out of scope.
- Agent decider.