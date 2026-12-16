# Task routing

Bundled Microvac plugin `task-routing` (package `packages/microvac-task-routing`, `@microvac/plugin-task-routing`). Decision records: ADR 0016, 0021, 0025. Terms: `GLOSSARY.md` (Task routing, Decider, Routing card, Model allowlist, Hesitation, Sweep).

## Eligible task

- status `todo`, no assignee (agent or user);
- not a routine execution (`originKind = routine_execution`);
- no `no-auto-route` label (the one opt-out kept from the previous router);
- `backlog` tasks are never routed.

A task created **already assigned** to an agent is never given another agent; with `routeModelForAssigned` on, only its run settings are chosen (see [Tasks created already assigned](#tasks-created-already-assigned-mon-1664)).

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
| Run settings | model allowlist entries + "keep the agent's model" | no run settings set by a human; on a task created already assigned, see MON-1664 below | keep the agent's model |

- Sub-tasks without project inherit their nearest ancestor's project, without a decider call.
- A task already assigned never gets the assignee question. A root one without project gets the project question; one assigned to an agent without run settings gets the run settings question (MON-1664); both in one call, tried once.
- Candidates: the company's agents except paused, terminated or pending approval. Agents in error stay candidates. With reserved projects on, an agent reserved to some projects is not a candidate for a task without project (ADR 0025).
- Decision order (ADR 0025, per company): `project-first` (default) asks the project in a first call, then the agent (and run settings) among that project's candidates in a second call; `together` asks everything in one call.
- Routing card per candidate: name, title, `capabilities` field.
- Thresholds per company, defaults: top probability ≥ 0.70 **and** margin over the second ≥ 0.15.
- All answers are applied in **one** issue update (assignee, project, `assigneeAdapterOverrides`) so the assignee wakes with them.

## Decider

Interface `Decider.decide(task, candidates, projects, allowlist) → answers | hesitation | failure`.

- V1: `DecisionModelDecider` on `decisionModelService` with a feature `defineDecisionFeature("tasks.route", { background: true })`, one call per task (two with the `project-first` order: project, then agent), questions as `choice`. Request ≤ 32 KB (service limit): routing cards are truncated (cap per card) to stay under it.
- Failure (not configured, budget, timeout, invalid answer) is **not** hesitation: the task is left as is and the sweep retries. Refusals and invalid answers never become assignments.
- Later: an agent decider (out of scope).

## Hesitation policy (per company)

- `fallback-agent`: assign to the configured agent.
- `decision-card` (product default): leave the task unassigned and post a decision card on it offering the top three candidates; answering assigns. The card includes a task link, title, known project, and a bounded description excerpt so the choice can be made without opening the task. Existing pending cards retain their original content.

## Model allowlist (per company)

Entries `{ model, effort, provider, whenToUse, agentIds? }`, **cheapest first**. "Keep the agent's model" is always offered. The agent's base model is its adapter config. `provider` (`anthropic`, `openai-codex`…) goes to the adapter with the model, and names the quota checked.

### Model choice, fixed models and quotas (MON-1368)

The decider picks the cheapest entry that does the task well (a triage or a check: a small model; design or hard development: a strong one). Then, for the agent the task goes to (`run-settings.js`):

1. Agent in `pinnedModelAgentIds` (its model is fixed by a human): its own model, always. Same on a decision card answer.
2. Run settings set by a human on the task: the question is not asked (`runSettingsSetByHuman`).
3. Confident choice whose provider is under `quotaLimit` (default 90 % used): applied.
4. Otherwise, never over a quota: the decider's next ranked option with quota, else the nearest cheaper entry with quota, else the cheapest one with quota; every provider over: the cheapest entry of the least used provider. Kept models move off a provider over its quota the same way.

Quota: `quotaCommand` in the plugin config (`microvac.yml`), e.g. `[hermes, usage, --provider, "{provider}", --json]`, run without a shell per provider in play, cached 5 min; the fullest window's `used_percent` counts. Unreadable or no command: unknown, so usable.

### Entries reserved to some agents

An entry may carry `agentIds`: the only agents it may be chosen for (absent or empty: every agent). Use it to keep a provider for the agents that need it, e.g. Codex for the developers.

- The decider sees a reserved entry only when one of its agents is a candidate, labelled `(only for <names>)`.
- A reserved entry the decider picks for another agent is never applied: the decider's next ranked option the agent may use, else the nearest cheaper entry it may use, else its own model.
- Quota rescue: when every entry the agent may use (and its own model) is over `quotaLimit`, the cheapest entry with quota is applied even if it is reserved to other agents, rather than a run bound to fail.
- Agents setting run settings on a task: a reserved entry is allowed only when the task's assignee (an agent id in the request, else the current assignee) is one of its agents; otherwise **422** with the entries that assignee may use. A reassignment does not re-check run settings already on the task.

- Agents creating or updating a task may set run settings only from the allowlist: anything else answers **422** listing the allowed entries. Needs a hook point in the issue create/update path.
- Humans are never limited by the allowlist.

## Tasks created already assigned (MON-1664)

Measured over 7 days on MON: 272 of the 295 tasks agents created were created already assigned, without run settings, so they ran on the agent's base model. Routing now chooses their run settings (model and effort), **never their agent**.

- **Setting**: `routeModelForAssigned`, per company, **on by default** (panel: "Also choose the model and effort of tasks created already assigned…").
- **Asked when**: status `todo`, assigned to an agent (not a user), no run settings on the task, not started (`startedAt` and `executionRunId` empty), not an agent conversation (`conversationAgentId` / scope `chat`), not a routine run, no `no-auto-route` label, a non-empty allowlist, the agent not in `pinnedModelAgentIds`, never routed before (no `task_routing.*` activity on the task).
- **Final run settings**: any run settings already on the task are kept, whoever set them: a human, the creating agent (allowlist-checked on create), or a task mode that imposes a model (e.g. the Wayfinder `modelByMode` setting, MON-1663, which writes run settings). The port re-checks this at write time, so a choice never overwrites run settings set meanwhile, nor lands on a task that changed hands (`runSettingsFor`).
- **Request**: cheaper than a full routing: one `runSettings` question (plus the project one on a root task without project), no routing cards. Options: the allowlist entries this agent may use (entries reserved to other agents via `agentIds` are left out) + "keep the agent's model". Then the same rules as any routed task (`run-settings.js`): fixed models, quota guard at `quotaLimit`, quota rescue.
- **Apply**: `assigneeAdapterOverrides` only, no assignment and no wake (the creation already queued it). Comment `Run settings chosen by task routing: claude-haiku-5-5 · low` (with `Routed to project …` first when a project was chosen). Keeping the agent's model writes no comment, only the `task_routing.applied` trace. Activity details carry `runSettingsFor: <agentId>` and never `agentId`, so the routing refusal (ADR 0021) does not apply: the agent was not routed.
- **Before the first run**: agents start a created task within seconds (median about 4 s), before any after-the-fact routing. The server's task create, child create and accepted plan decomposition therefore hold the assignee's wake on the hook point `issue.assignmentWake.before` (`server/src/microvac/assignment-wake-hold.ts`): the plugin routes the task (or joins the routing under way) and the wake follows, at most 40 s later; a plugin failure or timeout never cancels the wake. Without the plugin the wake is immediate, as before.
- **Paths**: the hold above, the live `issue.created` event (debounced, dropped when the hold already routes) and the 10-minute sweep (`eligibleTaskIds` with `modelForAssigned`, for tasks whose run has not started yet). One trace per task: the task is never asked twice, whatever the outcome (applied, kept, failed).
- **Assigned later**: a task assigned by an update follows the same rule through the event path and the sweep, without the wake hold: the choice lands only while its run has not started.

## Trace

- Short **English** comment on the task, e.g. `Routed to Takumi (96 %, next: Kael 3 %) · project Tsuzuri · claude-sonnet-5 · medium`. The model the run uses is always named: `(agent's model)`, `(agent's fixed model)`, or `(anthropic quota at 93 %)` when the quota moved it. Activity details carry `runSettings: { model, effort, source, quota? }`. Translation comes later with i18n.
- Activity entry `task_routing.applied` / `task_routing.hesitated` / `task_routing.failed`.
- Cost: Activity › Costs › Decisions (decision model ledger).

## Settings

- `microvac.yml`: entry `task-routing` (on/off), `config.sweepMinutes`, `config.quotaCommand`.
- Per company, in the plugin's panel (Settings › Plugins › Task routing, company selector): enabled, thresholds, hesitation policy (+ fallback agent), model allowlist, project routing on/off, run settings of tasks created assigned on/off (`routeModelForAssigned`, MON-1664), decision order. API only for now: `allowlist[].provider`, `pinnedModelAgentIds`, `quotaLimit` (the panel keeps them on save).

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
- `server/src/microvac/task-routing/`: the `taskRoutingPort` the plugin opens in its own context through the kernel's `microvacPorts` registry (`port.ts`, MON-1837): the port runs only while the plugin does and has no separate built-in row in Settings > Plugins, the settings store and the `GET/PUT /api/companies/:companyId/microvac/task-routing` routes (reading: company access; writing: board users who manage AI connections).
- `server/src/microvac/run-settings-policy.ts`: the `issue.runSettings.check` hook point, called on task create, child create and update when an agent sets run settings.
- `server/src/microvac/assignment-wake-hold.ts`: the `issue.assignmentWake.before` hook point holding a created task's first wake while the plugin chooses its run settings (MON-1664).
- `server/src/microvac/assignment-policy.ts`: the `issue.assignment.check` hook point (422 `agent_reserved_to_projects`); `server/src/microvac/wake-prompt.ts`: the `issue.wakePrompt.sections` hook point. The plugin fills both in `src/reservations.js`.
- `ui/src/microvac/agent-settings/AgentSettingsSlot.tsx`: the `microvac.agent-settings` slot on the agent page; the plugin's `src/reserved-projects-panel.tsx` occupies it.

## Reserved projects and routing refusal (ADR 0021)

- **Reserved projects**: per-agent list edited on the agent page, next to the routing card. Empty = any project.
- **Candidates**: for a task with a project, drop agents whose reserved projects exclude it. Since ADR 0025, tasks without a project drop every reserved agent.
- **Decider state**: when the task has a project, send its name and description; the assignee instruction says the project is authoritative.
- **Consistency** (`together` order only): for a task without a project, keep one call; an answer pairing a project with an agent reserved elsewhere is a hesitation.
- **Agents assigning**: create, child create and update by an agent that would assign a reserved agent outside its projects answer **422** with the agent's reserved projects (same hook point as the model allowlist). Humans are never limited.
- **Routing refusal**: the wake of a routed task tells the agent to unassign itself with a short comment and start nothing when the task is outside its routing card. The router re-routes without every agent that refused; the second refusal on the same task is a hesitation.
- **Setting**: per company, "Reserved projects" on by default in the task routing panel.
- **Trace**: activity `task_routing.hesitated` with reason `inconsistent_project` or `refused_twice`.

### Assumptions checked (2026-12-05)

All three held, each with one new outlet in the core (hook points only, no migration).

| Assumption | Result |
| --- | --- |
| The agent page can host a Microvac field next to `capabilities` (plugin slot or core field) | Held with a new slot. The routing card (`capabilities`) has no editor in the UI; the closest place is the agent's Settings › Permissions view, whose "Capabilities" panel lists what the agent may do. A Microvac slot `microvac.agent-settings` (context: company id, agent id, agent name) now follows that panel; the task routing plugin fills it with the reserved projects field. Storage: the plugin's settings store (`microvac-task-routing.json`), per company `reservations: { agentId: projectId[] }`, written by `PUT /api/companies/:companyId/microvac/task-routing/agents/:agentId/reserved-projects`. No database migration. |
| The routed task's wake prompt can carry an extra instruction from the plugin for every adapter | Held with a new hook point `issue.wakePrompt.sections` (`server/src/microvac/wake-prompt.ts`), applied in `services/heartbeat/task-context.ts`. Its sections are appended to `paperclipTaskMarkdown` and its assignment / compact variants, which every adapter renders: `renderPaperclipWakePrompt` in `adapter-utils` (Claude, Codex, Cursor, Gemini, Grok, Kimi, OpenCode, Pi, OpenClaw), the Hermes adapter (reads `paperclipTaskMarkdown`) and the native runner (`native-execution-input.ts`). |
| Unassignments by the assignee after `task_routing.applied` are readable from the activity log | Held. `PATCH /api/issues/:id` by an agent logs `issue.updated` with the agent as actor, `assigneeAgentId: null` and `_previous.assigneeAgentId`; `POST /api/issues/:id/release` logs `issue.released` with the agent as actor. Routing traces carry `agentId`. A refusal is such an unassignment by the agent the last routing trace named. |

The 422 for agents uses a sibling hook point, `issue.assignment.check` (`server/src/microvac/assignment-policy.ts`), called from the route's `assertCanAssignTasks` after the access check. The model allowlist hook runs before the assignee reference is resolved and the project inherited; the assignment check needs both. It covers task create, child create, the children batch, update, suggested-task creation and checkout.

### Reference instance (MON)

- Kael - Lead Dev Nefald and Noa - Product Manager Nefald: reserved projects = Nefald until 2026-12-08, when they moved to the Nefald company (NEF) and the MON reservations were removed.
- Decision order (ADR 0025): `project-first`.
- Kael's routing card: "Plugins" made explicit as "Minecraft (Java) plugins".

## Out of scope (later topics)

- ~~**Run concurrency plugin**: instance-wide and per-provider limits on parallel agent runs (replaces the wrapper's slots). Next grill.~~ Built in the core instead, without a grill (MON-1176, `server/src/services/heartbeat/instance-run-slots.ts`): runs wait in Microvac for an instance slot or a shared Hermes profile. It stays in the core (decision of 2026-12-04).
- **Task types plugin**: decided 2026-12-04 as plugin task modes, see `task-modes.md` (ADR 0018).
- **i18n**: decided 2026-12-04 for the whole UI, see `i18n.md` (ADR 0020). Text agents write stays out of scope.
- Agent decider.
- Decision order (ADR 0025): `project-first`.
