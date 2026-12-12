# Project pause and snooze

ADR: [0030](adr/0030-manual-project-pause-and-snooze.md). Module: `server/src/microvac/project-pause/`.

## API

| Route | Body | Effect |
| --- | --- | --- |
| `POST /api/projects/:id/pause` | `{ note?, stopActiveRuns?: false }` | Manual pause, no date. |
| `POST /api/projects/:id/snooze` | `{ resumeAt, resumeBehaviour?, note?, stopActiveRuns?: false }` | Manual pause until `resumeAt` (must be in the future). |
| `POST /api/projects/:id/resume` | `{}` | Lifts a manual pause. 409 when the project is not paused or is held by its budget. |
| `POST /api/projects/:id/reopen-request` | `{ reason }` | Anyone who can see the project asks the board to resume it: a « Resume project X? » card; approving it resumes the project. One pending card per project (200 `alreadyPending`). |

CLI: `paperclipai project pause|snooze|resume|reopen-request <projectId>`.

All three answer `{ project, stoppedRunIds? }`.

Rights: a board user who can see the project; an agent needs `projects:pause`, which the CEO holds by default. An agent that tries to change or lift a pause a person set gets a 403 with `details.code = "project_paused_by_human"`; it posts a reopen request instead.

## Record

A pause writes `pause_reason = manual`, `paused_at`, `paused_by_actor_type` (`user` | `agent`), `paused_by_actor_id` and `pause_note`; a snooze adds `resume_at` and, when chosen, `resume_behaviour`. The project status is never written. A manual pause replaces a budget hold, and the budget never lifts it (budgets only lift `pause_reason = budget`).

`stopActiveRuns` cancels the project's runs in progress (runs whose context or issue belongs to the project). Without it they finish and nothing new starts: dispatch, routines, issue wake and checkout already refuse a paused project.

## Work during a pause

The project list shows the manual pause or snooze marker alongside the unchanged project status. The sidebar also moves manually paused projects below active projects.

- Tasks keep their status. Assigned agents are not woken: the wake is held (`budget.blocked` with `pause_reason = manual`) and the task waits, without an escalation comment. When the project resumes, held work is released and each task starts once.
- People can create, comment and assign. `reactivateProject: true` on `POST /companies/:id/issues`, `POST /issues/:id/children` or `PATCH /issues/:id`, sent by a board user, resumes a manually paused project first (default off; `projectPausePrefs.reactivateOnTaskDefault` drives the UI default). Agents' flag is ignored.
- Decisions (attention cards) of a manually paused project are hidden and come back at resume. Resume and reopen cards carry no project, so they always show.
- A task blocked by a task of a manually paused project gets the block reason `blocked_by_paused_project`: « Blocked by project X, paused until <date> » (« …, paused » without a date).

## Snooze end

`microvac-project-snooze-resume` is a scoped deadline queue: one saved deadline per company, loaded at start, so a date that passed while the server was down is handled on the next start. The behaviour is the snooze's `resume_behaviour`, else the company's `projectPausePrefs.resumeBehaviour`:

- `resume_notify` (default): the project resumes and a `request_board_approval` card of kind `project_resume_notice` tells the board; answering it only clears it.
- `ask`: the date is cleared and a card of kind `project_resume` asks « Resume project X? ». The project stays paused until someone answers; approving resumes it.
- `resume_silent`: the project resumes, nothing else.

## Company settings

`companies.project_pause_prefs` (`projectPausePrefs` in the API, board-only on `PATCH /api/companies/:id`): `resumeBehaviour` and `reactivateOnTaskDefault` (default of « Reactivate the project » when a person creates or assigns a task in a paused project).

## Activity

`project.paused`, `project.snoozed`, `project.resumed` (with `source`: `manual`, `snooze` or `approval`) and `project.snooze_ended` (for `ask`).
