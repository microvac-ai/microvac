# 37. Watch plan: one monitor runs an ordered list of checks, provided by a plugin

- Status: accepted
- Date: 2026-12-14
- Source: grill from MON-1762 (`docs/microvac/grill-notes-watch-plan.md`). Extends ADR 0032 (merge on green) and the probe monitors; does not replace them.

## Context

A task that ships a PR waits on several things in a row: CI green, merge, the release workflow on the merge commit, the new version on npm. Each existing monitor (`github_pr_checks`, `github_workflow_run`, `http_content_match`, `external_service`) covers one of them and is cleared after each wake, so the agent wakes at every stage only to re-arm the next one. MON-1762 on 14/12: 5 monitor wakes for one merged PR; across the company that day, 22 of 35 real runs were monitor wakes, about half of them for a result that needed no agent (CI passed, release passed). Monitor kinds are hard-wired in `heartbeat/scheduling.ts`; no plugin can add one.

## Decision

- **Core extension point.** A registry of monitor kinds: a kind registers its validator, its check function (reschedule or wake) and its redaction rule. Dispatch in `dispatchClaimedIssueMonitor` goes through the registry. The four existing kinds move onto it with no behaviour change. Still one monitor per task.
- **Watch-plan plugin** (Microvac plugin, trusted, in-process; bundled, off by default, on for Antoine's instance) registers the kind `watch_plan`: an ordered list of checks. A check starts when the previous one passes and receives its outputs (head SHA, merge SHA, version). v1 check types: PR CI, PR merge (action), workflow run on a SHA, npm version on a dist-tag, plus the existing URL content and external service.
- **Wake only on trouble.** A failed or timed-out check wakes the assignee with a report (failed check, reason, checks already passed) and pauses the plan without deleting it. A plan that passes entirely sets the task `done` without a wake (summary system comment), unless a review stage prevents closing.
- **Invalidation.** A passed check stays passed while its inputs are unchanged. A new commit on the PR resets the plan to its first check automatically, so after a fix the agent pushes and ends its run; it may also re-arm explicitly.
- **The server acts.** Merge step: merge commit pinned to the checked SHA, never squash, branch protection decides (ADR 0032 rules). Flake re-run: per-check setting, default 1 "re-run failed jobs" per head commit before waking. A workflow run cancelled by concurrency is followed to the newest run of the same workflow whose head contains our commit; none → wake. Both writes need a company token with write access; the instance-wide server token is never used to write.
- **Templates.** Named plan templates per project, edited in the plugin page. An agent arms a template with its parameters (the PR URL) or passes an ad-hoc list. A per-project **default template**: when an agent arms a plain PR CI monitor (`monitor-pr`) on that project, the server arms the default template instead; plain monitors stay available elsewhere. Agents may propose a template or a change only through a decision card the human approves.
- **State** lives in a plugin-owned table (plan, checks, per-check history) referenced from `executionPolicy.monitor`; the task page shows a checklist (state of each check, next check time, failure reason).

## Alternatives rejected

- Extending the core monitor into a list without a plugin: a new capability goes in a plugin configured from the UI; the core only gains the missing extension point, for every kind.
- Isolated (SDK) plugin: needs the scheduler, the GitHub credential resolution and the issue update path in-process.
- Checks in parallel: later checks need outputs of earlier ones (the release run exists only after the merge; the expected version only after the release).
- Waking on every passed stage, or after a fully green plan: the run would only confirm what the system comment records.

## Consequences

- Expected: at most 1 monitor-wake run per merged PR on average over 7 days (measured from 14/12: about 3 to 5).
- The server writes to GitHub on its own (merge, re-run): a read-only token turns those steps into wakes.
- A paused plan keeps polling the PR head; the disposition guard counts it as a live wake path, which removes the "in_review with no wake path" state seen on MON-1737.
- The npm check depends on the semantic-release tag format (`microvac-v<version>` here; `tagPrefix` is a template setting) and tolerates registry lag.
