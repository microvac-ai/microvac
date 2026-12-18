# PR CI monitor

An agent that waits for GitHub CI ends its run. The server checks CI and wakes the agent when CI is finished. Do not wait for CI inside a run with `sleep` or `gh` polling: a run that waits uses tool timeouts (600 s) and fails.

## Use

```sh
microvac issue monitor-pr <issueId> --pr https://github.com/<owner>/<repo>/pull/<n> \
  [--every 10m] [--max-attempts 6] [--timeout 2h] [--notes "..."] [--merge-on-green]
```

(`paperclipai issue monitor-pr` in a source checkout.) The command reads the issue, then sends `PATCH /api/issues/{id}` with `executionPolicy.monitor`:

| Field | Value |
| --- | --- |
| `kind` | `github_pr_checks` |
| `externalRef` | Canonical PR URL. A non-default interval is stored as `#every=<seconds>`. |
| `nextCheckAt` | Now + `--every` (default 10 min, 1 min to 6 h). |
| `maxAttempts` | `--max-attempts` (default 6). |
| `timeoutAt` | Now + `--timeout`, or null. |
| `serviceName` | `GitHub PR checks` |
| `mergeOnGreen` | `true` with `--merge-on-green`, else absent. See [Merge on green](#merge-on-green). |

An agent can also send this monitor itself through the API. The server rejects a `github_pr_checks` monitor without a valid `https://github.com/<owner>/<repo>/pull/<n>` URL (422). It rejects a query string, credentials, a port and other hosts. Because the canonical URL holds no secret, the server does not redact it. Other monitor kinds keep `externalRef` redacted.

## Merge on green

Set `executionPolicy.monitor.mergeOnGreen: true` on a `github_pr_checks` monitor (CLI `--merge-on-green`, runner tool `set_task_monitor` field `monitor.mergeOnGreen`) when the task is finished once the pull request is merged. The server then merges the pull request itself instead of waking the agent to do it ([ADR 0032](adr/0032-pr-ci-monitor-merge-on-green.md)).

- When every check passed, the server calls `PUT /repos/{owner}/{repo}/pulls/{n}/merge` with `merge_method: merge` (a merge commit, never squash or rebase) and `sha` = the head commit that CI checked. The required checks and reviews of the branch protection still apply: GitHub refuses a merge that they block.
- After a merge, the server clears the monitor (`clearReason: done`), sets the issue to `done`, and posts a system comment "PR merged by Microvac" with the PR URL and the merge commit SHA. It does not wake the agent. The activity log gets `issue.updated` with `source: pr_ci_monitor_merge_on_green`, `prUrl` and `mergeSha`.
- The server wakes the agent (`issue_monitor_due`, `prCi.merge.outcome: failed`) when it cannot merge: a merge conflict (`merge_conflict`), a draft (`draft`), GitHub refuses the merge (`not_mergeable`, `head_changed`, `merge_forbidden`, `github_not_found`), a GitHub error, or the only token is the instance-wide server token (`merge_credential_unavailable`; that token never merges). The agent merges with a merge commit itself or fixes the cause.
- CI failed, pending, merged or closed, and `unchecked`: unchanged, the agent is woken as without `mergeOnGreen`.
- The issue stays open and the agent is woken with the merge in `prCi` (`status: merged`, `merge.outcome: merged`) when completing it is not plain: the issue needs a required quality review, or `done` would start a configured review stage.
- The server does not delete the branch. The repository setting "Automatically delete head branches" applies as for any merge.
- The token needs write access to the repository (pull requests and contents). `mergeOnGreen` on another monitor kind is refused (422).

## Script monitors only for CI

An agent never watches CI by waking itself. The server refuses (422) an agent monitor of kind `external_service` (or without kind) whose `serviceName`, `notes` or `externalRef` names CI: `CI`, `github-ci`, `GitHub Actions`, `gh pr view|checks`, `gh run view|watch`, `statusCheckRollup`, PR checks, a workflow run or an `actions/runs/<id>` URL. Use `github_pr_checks` for a pull request and `github_workflow_run` ([probe monitors](probe-monitors.md)) for an Actions run. A board user is not refused. The guard runs on issue create, child create, `PATCH /api/issues/{id}` when the monitor changes, and the runner tool `set_task_monitor`. The plugin (`packages/microvac-pr-ci-monitor/src/agent-ci-guard.js`) detects CI waits; the server adapter (`server/src/microvac/pr-ci-monitor/agent-ci-guard.ts`) reads the current global policy and returns HTTP 422. The guard applies while the [global policy](global-policies.md) `ci-script-monitor` is on, which is the default; an instance admin can switch it off.

A script monitor wake already carries the result (`prCi`, `probe`). The agent acts on it without reading CI itself; on `pending`, it re-arms the same script monitor.

## Disposition rule

A monitor fires only while the issue is `in_progress` or `in_review`, with an agent assignee and no user assignee. Set the monitor, keep the issue in one of these statuses, then end the run. Do not set the issue to `done`, `blocked` or `todo` while CI runs: the monitor then does not fire. The CLI refuses an issue in another status.

## Server behaviour

When the monitor is due, the scheduler (`tickDueIssueMonitors`) calls the Microvac hook `server/src/microvac/pr-ci-monitor/`. The hook reads the pull request, the check runs and the commit statuses of the head commit.

| Result | Action |
| --- | --- |
| All checks complete, none failed | Wake: `passed`. With `mergeOnGreen`: the server merges, closes the issue, no wake; a refused merge wakes with `prCi.merge`. |
| All checks complete, one or more failed | Wake: `failed`, with the names of the failed checks. |
| Pull request merged or closed | Wake: `merged` or `closed`, also when checks are pending. |
| A check is pending, or the head has no checks yet | No wake. `nextCheckAt` += interval (clamped to `timeoutAt`). The attempt is counted. |
| Checks still running at the last attempt, and no `timeoutAt` | No wake, once (MON-1867). The server raises `maxAttempts` to cover 3 more hours at the monitor interval (capped at 100) and sets `timeoutAt` to now + 3 h. |
| Pending at the last attempt (head without checks, or limits already extended), at `timeoutAt`, or on "check now" | Wake: `pending`, reason `attempts_exhausted`, `timeout` or `manual_check`. |
| GitHub 5xx, rate limit or network error | Same as pending (retry), and a wake at the last attempt. |
| No credential, token refused, or repository not visible | Wake: `unchecked`, with the reason. The agent examines CI itself. |

The newest run of a re-run check replaces the older run. `skipped` and `neutral` count as passed. `failure`, `timed_out`, `cancelled`, `action_required` and `startup_failure` count as failed.

A wake keeps the reason `issue_monitor_due`. The wake payload and the run context get a `prCi` object: `status`, `prUrl`, `headSha`, `failingChecks`, `pendingChecks`, `attempt`, `maxAttempts`, `credentialSource`, `reason`, `summary`, and `merge` (only for a `mergeOnGreen` monitor whose CI passed: `method`, `outcome`, `mergeSha`, `reason`, `message`). The server also posts the summary as a system comment on the issue and puts its id in `wakeCommentIds`. A reschedule writes the activity `issue.monitor_rescheduled` and does not wake the agent. After a wake, the monitor is cleared as for any other monitor.

For agent-scheduled `external_service` (including legacy kind `null`) monitors, the server clamps `nextCheckAt` to at least 60 minutes from scheduling time and defaults `maxAttempts` to 4. The persisted monitor in the `set_task_monitor` receipt reflects those effective values. This does not apply to the server-owned AI provider quota monitor, `github_pr_checks`, or the [probe monitors](probe-monitors.md) `http_content_match` and `github_workflow_run`. When a monitor's attempt budget or timeout is exhausted, `tickDueIssueMonitors` clears it and invokes the configured recovery policy: `wake_owner` is a one-time recovery wake (not another scheduled monitor), while `create_recovery_issue` and `escalate_to_board` follow their existing recovery paths. The agent must establish a new explicit waiting path only if appropriate.

## Credentials

The hook uses `resolvePrCiCredential` (`server/src/microvac/pr-ci-monitor/scheduler-hook.ts`), in this order:

1. The company's GitHub connection (Settings > Connections), resolved like a git push by the assignee: the agent's dedicated grant, else the grant of the issue's responsible user, else a standing delegation to the agent (`source: managed_connection`). A connection that is configured but unusable (expired, ambiguous) falls through to the next sources: this is a read-only check.
2. A company secret named `GITHUB_TOKEN`, `GH_TOKEN` or `PAPERCLIP_GITHUB_TOKEN` (`source: company_secret`).
3. The server environment `GITHUB_TOKEN` or `GH_TOKEN` (`source: server_env`). The server token is instance-wide, so the hook uses it only for a public repository. For a private or not-found repository it wakes with `unchecked` / `company_token_required`.
4. No token: the hook does not call GitHub. It wakes the agent at the scheduled time with `unchecked` / `no_credential`.

The token goes only into the `Authorization` header. It is never written to the wake payload, the comment or the activity log.

## Plugin gating (MON-1852, ADR 0017)

`github_pr_checks` dispatches, and can be newly armed, only while the
bundled plugin `@microvac/plugin-pr-ci-monitor` is on (Settings > Plugins).
The engine (`decide.ts`, `github.ts`, `policy.ts`, `scheduler-hook.ts`) stays
in core and keeps running unconditionally — only the *registration* in the
dispatch registry is plugin-gated, through
`server/src/microvac/pr-ci-monitor/registration-port.ts`
(`prCiMonitorPort`, opened by the plugin in its own Cordis context, same
mechanism as `probeMonitorsPort`/`taskRoutingPort`/`salesPort`, MON-1837 and
MON-1846).

Off: arming a new `github_pr_checks` monitor through issue create,
child-create, decomposition or `PATCH /api/issues/{id}` (`microvac issue
monitor-pr`, or a direct API call) is refused with a 422 (`Monitor kind
"github_pr_checks" is not available right now (its plugin may be
disabled)`, `assertMonitorKindAvailable` in `services/issue-monitors.ts`)
instead of a crash; the CLI prints that message (`handleCommandError`). The
`set_task_monitor` runner tool checks the same way. A monitor armed before
the plugin was turned off keeps its stored row untouched and simply stops
progressing until the plugin is back on.

On again: `services/heartbeat/scheduling.ts` attaches the same
`MonitorKindDefinition` on every server start regardless of the plugin's
on/off state (`attachPrCiMonitorDefinition`); the plugin's `apply()` just
arms it. Dispatch resumes from the stored row, with no data loss.

## Code

| Path | Role |
| --- | --- |
| `packages/shared/src/microvac/pr-ci-monitor.ts` | Kind, PR URL parser, interval parser. |
| `server/src/microvac/pr-ci-monitor/github.ts` | GitHub fetch (injectable `fetch`), CI classifier, `mergePullRequest`. |
| `server/src/microvac/pr-ci-monitor/decide.ts` | Reschedule, wake or merge decision. |
| `server/src/microvac/pr-ci-monitor/scheduler-hook.ts` | Database update, comment, wake context, task close after a merge. |
| `server/src/microvac/pr-ci-monitor/policy.ts` | `externalRef` and `mergeOnGreen` validation, redaction exception. |
| `server/src/microvac/pr-ci-monitor/registration-port.ts` | `prCiMonitorPort`: arms/disarms `github_pr_checks` in the dispatch registry while `@microvac/plugin-pr-ci-monitor` is on. |
| `packages/microvac-pr-ci-monitor/src/index.js` | The bundled plugin itself (opens `prCiMonitorPort`; no UI). |
| `cli/src/microvac/issue-monitor-pr.ts` | CLI command. |

Hooks in upstream files: the monitor kind list (`packages/shared/src/constants.ts`), `normalizeIssueExecutionPolicy` and `redactIssueMonitorExternalRef` (`server/src/services/issue-execution-policy.ts`), `dispatchClaimedIssueMonitor` (`server/src/services/heartbeat/scheduling.ts`) and `registerIssueCommands` (`cli/src/commands/client/issue.ts`). No database migration.
