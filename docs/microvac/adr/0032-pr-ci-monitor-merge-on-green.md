# 32. PR CI monitor merges on green

- Status: accepted
- Date: 2026-12-12
- Source: MON-1665 (retro: 104 `issue_monitor_due` runs in 7 days whose `prCi.status` was `passed`, about 15 API calls each, only to merge the PR)

## Context

A `github_pr_checks` monitor wakes the assignee when CI finishes. When CI passed, the agent's run mostly reads the wake, merges the pull request and closes the task. That run costs a heartbeat and model calls for a step the server can do with the GitHub access the monitor already uses (`resolvePrCiCredential`).

## Decision

- An agent that arms a `github_pr_checks` monitor may set `executionPolicy.monitor.mergeOnGreen: true` (CLI `--merge-on-green`, runner tool `set_task_monitor`). The field is refused (422) on other kinds and stored only when true. Without it, behaviour is unchanged.
- When CI passed, the server merges with `PUT /pulls/{n}/merge`, `merge_method: merge`, pinned to the checked head `sha`. Merge commit only, never squash or rebase, so branch history stays intact. GitHub's branch protection decides whether the merge is allowed ("required checks green" is enforced there).
- After the merge the server clears the monitor (`clearReason: done`), sets the task to `done` through the normal issue update, posts a system comment with the PR URL and the merge SHA, and wakes nobody.
- It wakes the assignee (unchanged `issue_monitor_due`, `prCi.merge` with the reason) on a conflict, a draft, a merge refused by GitHub, a GitHub error, CI failed, or when the only token is the instance-wide server token (never used to write).
- The task stays open and the assignee is woken with the merge when closing is not plain: a required quality review or a review stage that `done` would start.
- The server does not delete the branch; the repository's "Automatically delete head branches" setting applies. No agent flow deletes branches today.

## Alternatives rejected

- Merging from a new native watch (MON-1168 `pr-ci-watch`): the monitor already holds the schedule, credential and wake path; a second loop would duplicate them.
- Squash merge: Microvac keeps one commit per logical change; a squash loses them.
- Waking the agent after a successful merge: the run would only confirm what the comment already records.

## Consequences

- No wake, no run, for a green and mergeable PR armed with `mergeOnGreen`.
- The GitHub token of a `mergeOnGreen` company needs write access; a read-only token turns every merge into a wake with `merge_forbidden`.
- `prCi` gains an optional `merge` object; consumers that ignore unknown fields are unaffected.
