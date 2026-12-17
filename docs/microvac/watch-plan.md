# Watch plan (ADR 0037)

A watch plan is one issue monitor (kind `watch_plan`) that walks an ordered
list of checks instead of a single wake-per-stage monitor. It exists because
shipping a PR is really several monitors in a row (CI green, merge, release
workflow, npm version), and chaining the existing single-purpose monitors
means the agent wakes at every stage just to re-arm the next one.

See the ADR (`docs/microvac/adr/0037-watch-plan-monitor-plugin.md`) for the
decision and its context; this doc is the operational "how do I use it" guide.

## Behaviour

- Checks run **in order**. A check starts only once the previous one has
  passed, and receives the plan's accumulated outputs so far (head SHA, merge
  SHA, version...).
- **Wake only on trouble.** A check that fails or times out pauses the plan
  (it is not deleted) and wakes the assignee with a report: which check
  failed, why, and which checks already passed.
- **Fully green = silent close.** Once every check has passed, the task
  closes `done` with a system summary comment and no wake — unless the
  issue's execution policy has a review stage, in which case the normal
  review transition happens instead.
- **Invalidation while paused.** A paused plan keeps polling its pull
  request. A new commit (a different head SHA from the one that paused the
  plan) restarts the plan silently at its first check — no wake, just a
  system comment recording the restart. If the pull request gets merged or
  closed by someone else while paused, the plan wakes the assignee again
  instead of polling forever. This is also what keeps a paused plan counted
  as a live wake path by the disposition guard
  (`services/recovery/issue-graph-liveness.ts`): a monitor with a live
  `nextCheckAt` is never mistaken for a dead one.
- **Flake tolerance.** Each check can set its own `maxAttempts` /
  `timeoutAt`; a transient failure is retried before the plan pauses and
  wakes.

## Check types

| `type` | What it checks | `params` |
| --- | --- | --- |
| `pr_ci` | CI status on the pull request's current head (same rules as the standalone `github_pr_checks` / `monitor-pr` probe) | `prUrl`, optional `maxAttempts`, `timeoutAt` |
| `pr_merge` | Merges the pull request once CI has passed (uses the head SHA a prior `pr_ci` check verified; never a squash merge — ADR 0032 rules) | `prUrl` |
| `workflow_on_sha` | A named GitHub Actions workflow succeeding on the merge SHA; a run cancelled by concurrency is followed to the newest run of the same workflow whose head contains the merge commit | `prUrl`, `workflowName`, `branch`, optional `appearTimeoutMs`, `completeTimeoutMs`, `intervalMs` |
| `npm_version` | A dist-tag on an npm package resolving to a version whose release tag (`<tagPrefix><version>`, default prefix `microvac-v`) contains the merge commit | `prUrl`, `package`, `distTag`, optional `tagPrefix`, `versionTimeoutMs`, `intervalMs` |
| `http_content_match` | A URL's response containing (or not containing) an expected string — the same check the standalone `http_content_match` probe monitor runs | `url`, `match` (`{ contains }` or `{ notContains }`), optional `maxAttempts`, `timeoutAt` |
| `external_service` | A service with no automated check: every automatic tick fails by naming the service (pauses the plan and wakes), and only a human-confirmed manual verification (through the normal interaction/decision flow) passes it | `serviceName`, optional `notes` |

The full list and exact schema are `WATCH_PLAN_CHECK_TYPES` and
`watchPlanCheckSpecSchema` in `packages/shared/src/microvac/watch-plan.ts`.

## Arming a plan

Arm an ad-hoc plan from the issue's run with the CLI, then end the run — the
server wakes the assignee only if a check fails or times out:

```sh
cat > plan.json <<'JSON'
{
  "checks": [
    { "type": "pr_ci", "params": { "prUrl": "https://github.com/microvac-ai/microvac/pull/355" } },
    { "type": "pr_merge", "params": { "prUrl": "https://github.com/microvac-ai/microvac/pull/355" } },
    { "type": "workflow_on_sha", "params": { "prUrl": "https://github.com/microvac-ai/microvac/pull/355", "workflowName": "quality-release", "branch": "rc" } },
    { "type": "npm_version", "params": { "prUrl": "https://github.com/microvac-ai/microvac/pull/355", "package": "@microvac/core", "distTag": "latest" } }
  ]
}
JSON
microvac issue monitor-plan <issueId> --plan plan.json
```

`--plan -` reads the JSON body from stdin instead of a file. The issue must
be `in_progress` or `in_review` (`monitor-plan` rejects any other status).
Under the hood this is `POST /api/issues/:id/watch-plan` (validates the
check list and creates or replaces the issue's single
`microvac_watch_plans` row) followed by a `PATCH` that arms the
`executionPolicy.monitor` with `kind: "watch_plan"` and an immediate first
check.

A project can define a default template. While the watch-plan plugin is active,
`monitor-pr` uses that template when the request has a valid PR URL. When the
plugin is inactive, `monitor-pr` keeps the standalone `github_pr_checks`
monitor. Templates and existing plans remain stored. The checklist is part of
`@microvac/plugin-watch-plan` and uses the existing `paperclip.taskDetailView`
slot. The former `@microvac/plugin-watch-plan-checklist` entry remains loadable
for existing configurations, but no longer renders a second checklist. The
browser plugin composition is established when the page loads: after changing
plugin activation, reload existing tabs. If a previously loaded checklist
receives a 404, it hides cached data and stops its interval until remounted.
Other request failures are displayed and retried on the normal interval.

## Where the pieces live

- `packages/shared/src/microvac/watch-plan.ts` — the check-type union, the
  `armWatchPlanRequestSchema` validator, the monitor kind constant.
- `server/src/microvac/watch-plan/engine.ts` — the plan's pure state machine
  (advance, pause-on-failure, restart-on-new-head). No I/O.
- `server/src/microvac/watch-plan/scheduler-hook.ts` — the monitor-kind
  `evaluate` hook: claims the plan, calls the right check decider, persists
  the result, posts the wake or the silent-close system comment.
- `server/src/microvac/watch-plan/check-deciders.ts` — one decider per check
  type, each wrapping the matching read (and, for `pr_merge`, write) against
  GitHub or npm.
- `server/src/microvac/watch-plan/paused-plan-poll.ts` — the paused-plan PR
  poller (`pollPausedPlanHead`) that detects a new commit or an external
  merge/close.
- `server/src/microvac/watch-plan/arm.ts` — validates and persists a plan row
  (`POST /api/issues/:id/watch-plan`).
- `server/src/services/heartbeat/scheduling.ts` — wires the six check
  deciders and the paused-plan poller into the monitor-kind registry for
  production.
- `cli/src/microvac/issue-monitor-plan.ts` — the `microvac issue
  monitor-plan` command.

## Tests

- `server/src/microvac/watch-plan/*.test.ts` and `*.db.test.ts` — the engine,
  the deciders, and the scheduler hook's dispatch (including the paused-plan
  invalidation paths) against stub checks.
- `server/src/microvac/watch-plan/mon-1762-scenario.db.test.ts` — the
  end-to-end integration test: the real `pr_ci` / `pr_merge` /
  `workflow_on_sha` / `npm_version` deciders against a simulated GitHub and
  npm registry, replaying the MON-1762 incident (CI red → wake; a new commit
  → the plan restarts silently; CI green → merge → the release run is
  cancelled by concurrency then followed to the run that superseded it → the
  npm version is found → the task closes `done` with no intermediate wake).
