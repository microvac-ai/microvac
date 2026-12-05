# 21. Agents reserved to projects, project-aware routing and routing refusal

- Status: accepted
- Date: 2026-12-05
- Amends: ADR 0016 (task routing)

## Context

On the reference instance, Microvac tasks keep landing on the Nefald squad. Measured on 2026-12-05: MON-1235 ("in the plugin list, let me toggle installed plugins"), created by the user in project Microvac, was routed to Kael - Lead Dev Nefald at 0.87 (next: Takumi 0.10), above the 0.70 / 0.15 thresholds. Kael had already received five other non-Nefald tasks from the previous router, three of them about "plugins".

Three causes:

1. The decider only reads the task's identifier, title and description (`routing.js` `buildRequest`). A project already set on the task is never sent, and candidates are filtered only by agent status.
2. Kael's routing card opens with "Plugins, BetonQuest…", which matches any Microvac plugin request.
3. The routed agent accepted the task, opened a worktree in the Microvac repo, asked the user a clarification card, then blocked the task behind a new task for the chief of staff. Task routing already re-routes a task an agent leaves, excluding that agent; nobody used it.

## Decision

- **Reserved projects**: a per-agent list of projects, edited on the agent page next to the routing card. A reserved agent is removed from the candidates of any task whose project is outside its list. It stays a candidate for tasks without a project. No inverse rule: a project with reserved agents still accepts other agents.
- **Project in the decider state**: when the task has a project, its name and description are sent with the task, and the assignee instruction says the project is authoritative.
- **One call, consistency check**: for a task without a project, project and assignee stay one decider call. An answer pairing a project with an agent reserved elsewhere is rejected and handled as a **hesitation** (no second call).
- **Agents are limited, humans are not**: an agent that assigns (create, child create, update) a reserved agent outside its projects gets a 422 naming the agent's reserved projects, through the same hook point as the model allowlist. Humans are never limited.
- **Routing refusal**: the wake of a routed task tells the agent that, if the task is outside its routing card, it must unassign itself with a short comment and start nothing (no worktree, no card, no new task). Task routing re-routes it without that agent; the **second** refusal on the same task becomes a hesitation (company policy: fallback agent or decision card).
- **Product feature**, on by default, with a per-company switch in the task routing panel. With no reserved projects declared, routing behaves as before.

## Alternatives rejected

- **Deriving reservation from the org chart** (agents under a project lead): the chief of staff leads Microvac and everyone reports to them, so every agent would be reserved to Microvac.
- **Two decider calls** (project first, then assignee among allowed agents): consistent by construction, but the user chose one call plus a rejection.
- **Prompt only** (project sent, no filter): the decider can still be confidently wrong, as MON-1235 showed at 0.87.
- **Keeping the escalation flow** (block + routing task for the chief of staff): four writes and a card to the user for what one unassignment solves.

## Consequences

- Needs a storage for reserved projects that both the routing plugin and the run-settings/assignment hook point read, and an agent page field to edit it.
- The routing refusal instruction ships with Microvac, so every adapter's wake prompt for a routed task carries it.
- The refusal counter is read from the activity log (unassignments by the assignee after a `task_routing.applied`), like the excluded agent today.
- Routing cards still matter: a vague card ("Plugins") keeps misleading the decider on tasks without a project.

## Implementation notes (2026-12-05)

- Storage: reserved projects live in the task routing plugin's store (`microvac-task-routing.json`, per company `reservations`), not in the agents table. No migration; the field reaches the agent page through a new Microvac slot `microvac.agent-settings`.
- "Same hook point as the model allowlist" became a sibling hook point at the same place in the flow: `issue.assignment.check`, called from `assertCanAssignTasks`, because the assignee reference and the inherited project are resolved only there.
- One per-company switch, "Reserved projects" (`reservedProjects`, on by default), governs the candidate filter, the consistency check, the 422 and the refusal instruction.
- The refusal instruction is offered on the routed agent's wakes until it comments on the task after the routing.
