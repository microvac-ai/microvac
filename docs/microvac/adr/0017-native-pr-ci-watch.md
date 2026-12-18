# 17. Native PR CI watch frees the run slot while an agent waits on GitHub

- Status: accepted
- Date: 2026-12-04

**Status note (MON-1852, 2026-12-18):** Microvac did not build the
`issue_pr_ci_watches` table and `registerPrCiWatchWork` worker this record
describes. The shipped design is the `github_pr_checks` monitor kind in the
core monitor-registry (`server/src/microvac/monitor-registry.ts`,
`docs/microvac/monitor-registry.md`), dispatched by
`server/src/microvac/pr-ci-monitor/` and exposed as `microvac issue
monitor-pr` (`docs/microvac/pr-ci-monitor.md`) — same freed-run-slot goal and
same "agent never waits on CI inside a run" rule this record argues for, a
different mechanism. Since MON-1852, that kind's *registration* is
plugin-gated behind `@microvac/plugin-pr-ci-monitor`
(`docs/microvac/pr-ci-monitor.md#plugin-gating`), the same switch ADR 0032 /
MON-1846 gave the probe monitor kinds. Kept for its context and rationale;
do not treat its mechanism section below as current behavior.

## Context

An agent that pushes a PR and waits for CI today keeps its run open (`gh pr checks --watch`
or similar), holding one of the company's run slots (`tools/paperclip-run-slot.py`,
`PAPERCLIP_RUN_SLOTS`) and its profile lock for the whole CI duration — about 16 shards on
microvac. Incident MON-1162 (2026-12-03): a Takumi run queued 11 minutes behind another run of
the same agent, then was marked `process_lost` and relaunched, costing roughly 30 minutes. The
existing rule that an issue waiting without a run must sit in `in_review`, never `in_progress`
(MON-1128: otherwise the assigned-work sweep relaunches it every ~15 minutes), already gives a
state for "waiting on something outside the agent"; nothing today drives that state back from a
GitHub PR. The only CI watcher in company-os (`tools/github-ci-quota-watch`) tracks Actions
quota, not a specific PR.

## Decision

- `PATCH /issues/:id` accepts an optional `pullRequestUrl` (GitHub PR URL or
  `owner/repo#number`). When present, Microvac starts (or replaces) a CI watch row for that
  issue in a new `issue_pr_ci_watches` table — native data, no agent or LLM involved.
- A scoped deadline worker (`registerPrCiWatchWork`, queue `pr-ci-watches`, the same
  `registerScopedDeadlineWork` primitive other native watchers use) polls each `watching` row at
  its `next_poll_at` (45 s nominal, exponential backoff capped at 15 min on GitHub errors,
  honoring `Retry-After`). It reads the PR and its head commit's check-runs through the
  company's existing GitHub App connection (`githubAppPrCiResolver`) — no separate client, no
  webhook to expose.
- The watch is read-only on the agent's behalf: the agent still chooses to move the issue to
  `in_review` and end its run (unenforced by the server; documented in the agents' shared
  instructions, `company-os/agents/_shared/core.md`).
- Conclusion is one of: `success` (every check-run passing: `success`, `neutral`, `skipped`),
  `failure` (at least one check-run failed, named with its link), or an anomaly — `pr_merged`,
  `pr_closed`, `no_checks` (20 minutes with no check-run reported at all), `timed_out` (24 hour
  ceiling), `unavailable` (no GitHub App connection reaches the repository). Every path posts
  one system comment on the issue (green/red/amber), moves the issue back to `in_progress` when
  it was `in_review`, and wakes the assignee through the same `issue_commented` wake a board
  comment produces — so a closed or merged PR the agent never returns to still surfaces instead
  of waiting forever.
- Microvac's own `Paperclip Review` check never gates the watch (it follows the agent review,
  not CI).
- An issue closed or cancelled while a watch is `watching` cancels the watch silently on the
  next poll; attaching a new PR to the same issue cancels the previous watch for that issue
  (only the latest PR is waited on).

## Consequences

- One run slot and one profile lock are freed for the full CI duration instead of held idle;
  the cost is a cold resume (instructions and context reloaded) when the wake fires.
- The agents' shared instructions (`agents/_shared/core.md`) now say explicitly: never wait on
  CI inside a run; attach the PR, move to `in_review`, end the run.
- A repository the company's GitHub App cannot read ends the watch as `unavailable` rather than
  polling forever; the agent must fix the connection before retrying.
- `issue_pr_ci_watches` joins the small family of native, LLM-free scheduled workers
  (`registerScopedDeadlineWork`); no new systemd timer or company-os script was added, per the
  ticket's constraint.
