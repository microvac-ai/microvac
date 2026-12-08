# 25. Task routing decision order: project first, then agent

- Status: accepted
- Date: 2026-12-08
- Amends: ADR 0021 (reserved projects: one call, tasks without project open to reserved agents), ADR 0016 (task routing)
- Source: grill of 2026-12-08 on the organization of the agents (company-os ADR 0028)

## Context

On the reference instance, measured on 2026-12-08: the router hesitated on 21 of its last 64 tasks (33 %), and general work still reached the Nefald squad (MON-1310). ADR 0021 kept one decider call for a task without project and only rejected an answer that paired a project with an agent reserved elsewhere. Two gaps remained:

1. A task without project is open to every agent, reserved ones included, so a reserved agent still gets general work whenever the decider picks it.
2. In one call, the decider picks the agent without knowing which project the task will land in; the consistency check turns a mismatch into a hesitation instead of a correct choice.

## Decision

- **New per-company setting `decisionOrder`**, edited in the task routing panel (Settings › Plugins › Task routing):
  - `project-first` (product default, and the reference instance value): a first decider call chooses the project of a root task without project; a second call chooses the agent among the candidates of that project, with the project sent as authoritative. Run settings are asked in the second call. All answers are still applied in **one** issue update.
  - `together`: the ADR 0021 behaviour, one call for project, agent and run settings, plus the consistency check.
- **Strict reservation**: with reserved projects on, an agent reserved to some projects is never a candidate for a task left without project (whatever the order). Agents assigning by hand are not newly limited: the 422 still covers only tasks of another project.
- When the project answer is below the thresholds or says "no project", routing goes on without project, so without reserved agents.
- A single candidate left after the project choice is assigned without a second call.
- Trace: the applied/hesitated activity carries `projectInvocationId` (first call) and `invocationId` (second call); the hesitation card is keyed on the second call.

## Alternatives rejected

- **Keep one call and only tighten prompts**: the decider stays confidently wrong on project-less tasks (MON-1235 at 0.87, MON-1310).
- **Agent first, then project**: the agent choice is the one that needs the project's scope.
- **Moving the Nefald squad to another company only**: done too (company-os ADR 0028), but routing inside a company with reserved agents still needs the order.

## Consequences

- Up to two decider calls per root task without project (cost visible in Activity › Costs › Decisions).
- A reserved agent gets project-less work only when a human assigns it.
- An older panel that does not send `decisionOrder` keeps the default (`project-first`).
