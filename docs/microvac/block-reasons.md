# Block reasons

A block reason says why an open issue cannot progress. It is computed on every
issue read from data Paperclip already stores and is never written to the
database; issue statuses (`blocked` included) are unchanged.

## Registry

The kernel service `blockReasons` (`server/src/microvac/block-reasons/registry.ts`)
holds the registered reasons. A Cordis plugin registers one with:

```ts
ctx.blockReasons.register({ id, label, priority, detect, candidates });
```

- `id`: stable, matches `BLOCK_REASON_ID_PATTERN` (`acme:waiting-ci` is fine).
- `priority`: lower wins when an issue has several reasons; the API returns the
  winner as `blockReason`.
- `detect(issues, scope)`: one batch query for a list of open issues, returning
  the ones with this reason and an optional detail (`text`, or the issue the
  cause sits on).
- `candidates(scope)`: every open issue of the company with this reason; it
  backs the `?blockReason=` list filter.

The registration is removed when the plugin stops. `done` and `cancelled`
issues never carry a reason.

## Default reasons

`server/src/microvac/block-reasons/defaults.ts`, priority order:

| id | priority | when |
| --- | --- | --- |
| `awaiting_human_answer` | 10 | a pending thread interaction (question, confirmation…) not addressed to an agent; the detail gives the oldest one's title (`text`) and id (`interactionId`) |
| `agent_failed` | 20 | the issue's last run failed or timed out, or a recovery action is open |
| `blocked_by_child` | 30 | an open subtask has a reason; the detail names the deepest subtask and its reason, with the question's `interactionId` when it waits on a human (depth capped at 8) |
| `blocked_by_paused_project` | 40 | an open task that `blocks` it sits in a manually paused or snoozed project (ADR 0030); the detail names the blocker, the project and `resumeAt`, text « Blocked by project X, paused until <date> » |

## API

- `GET /issues/:id` and `GET /companies/:companyId/issues` add
  `blockReason: { id, label, priority, detail? } | null` while the kernel runs.
  A detail that points at an issue the reader cannot see keeps only its
  `reasonId`.
- `GET /companies/:companyId/issues?blockReason=a,b` keeps open issues with one
  of the reasons; an unknown id matches nothing, a malformed id is a 400.
  `blockReason=*` matches every registered reason, plugin ones included (the
  Blocked page uses it, see `page-plugins.md`).

Cost, measured by `server/src/__tests__/microvac-block-reasons.test.ts` on a
210-issue list with embedded Postgres: about 148 ms without the reasons and
162 ms with them (median of 5).

## UI

- `ui/src/microvac/block-reasons/`: the row badge (`IssueRow`), the "Waiting on"
  row of the task properties panel, and the "Waiting on" section of the task
  filter (`IssueFilterState.blockReasons`).
- `ui/src/microvac/attention-categories.ts`: Needs You groups and filters
  attention cards by category (Questions, Subtasks, Agent failures, Reviews and
  approvals, Other); `ui/src/lib/attention.ts` only calls it.

Labels are English, like the rest of the board UI; a plugin's own reason shows
the label it registered.
