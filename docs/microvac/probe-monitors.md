# Probe monitors

An agent that waits for a deployment, a URL or a GitHub Actions run ends its run and sets a probe monitor. The server checks the condition itself and wakes the agent only when the condition is met, or when the wait ends. While the condition is not met, no agent run starts. This replaces `external_service` monitors that start a full run every 15 to 60 minutes only to see "staging still rc.57".

Two kinds, modeled on the [PR CI monitor](pr-ci-monitor.md):

| Kind | `externalRef` | Final when |
| --- | --- | --- |
| `http_content_match` | A public `http://` or `https://` URL. | The response is 2xx and the body (or one header) matches `match`. |
| `github_workflow_run` | `https://github.com/<owner>/<repo>/actions/runs/<id>` | The run status is `completed`. The wake carries its `conclusion`. |

## Use

With the CLI (`microvac issue monitor-probe <issueId> --kind <kind> ...`, MON-1734), or the runner tool `set_task_monitor`, or `PATCH /api/issues/{id}` with `executionPolicy.monitor`:

```sh
# GitHub Actions run outside a pull request
microvac issue monitor-probe MON-123 --kind github_workflow_run \
  --run https://github.com/microvac-ai/microvac/actions/runs/123456789 \
  --every 5m --max-attempts 24 --notes "Wait for the release workflow"

# Any other external condition the server cannot check itself (e.g. an npm publish)
microvac issue monitor-probe MON-123 --kind external_service \
  --service "npm publication (@microvac/cli)" --in 60m --max-attempts 8 \
  --notes "Wait for quality-release.yml to publish a new rc"
```

`--kind external_service` is not script-verified: each check starts a full agent run just to re-read a status, so `--in`/`--timeout` are bounded to 60 minutes–24 hours (`EXTERNAL_SERVICE_MONITOR_MIN_INTERVAL_MS`/`_MAX_INTERVAL_MS` in `cli/src/microvac/issue-monitor-probe.ts`) and the default is 4 attempts. Prefer `github_workflow_run` or `http_content_match` whenever the condition can be checked by the server instead.

Equivalent raw JSON body for `http_content_match` (PATCH or `set_task_monitor`):

```json
{
  "idempotencyKey": "wait-staging-rc58",
  "monitor": {
    "nextCheckAt": "<now + 5 min>",
    "notes": "Verify staging after rc.58 is live.",
    "kind": "http_content_match",
    "externalRef": "https://staging.example.com/api/version",
    "match": { "type": "literal", "pattern": "0.2.0-rc.58" },
    "timeoutAt": "<now + 2 h>"
  }
}
```

```json
{
  "idempotencyKey": "wait-release-run",
  "monitor": {
    "nextCheckAt": "<now + 5 min>",
    "notes": "Check the release workflow result.",
    "kind": "github_workflow_run",
    "externalRef": "https://github.com/microvac-ai/microvac/actions/runs/123456789"
  }
}
```

Then end the run as for any monitor (`paperclip_finish` with `yielded` and continuation `monitor`). Keep the issue `in_progress` or `in_review` (see the disposition rule in [pr-ci-monitor.md](pr-ci-monitor.md#disposition-rule)).

| Field | Value |
| --- | --- |
| `externalRef` | Stored canonical. A `#every=<seconds>` fragment sets the re-check interval (60 s to 6 h, default 5 min). |
| `match` | `http_content_match` only, required. `type`: `literal` (substring, case-sensitive) or `regex` (JavaScript, no flags). `pattern`: 1 to 300 characters. `header`: optional response header name; match its value instead of the body. `negate`: optional; final when the pattern is absent (for example "no longer rc.57"). |
| `maxAttempts` | Optional. Default 24 checks (2 h at the default interval). |
| `timeoutAt` | Optional deadline. The last re-check is clamped to it. |

The server rejects (422) a probe monitor without a valid URL, an `http_content_match` monitor without `match`, and `match` on any other kind. The schema rejects regexes with nested quantifiers (`(a+)+`) or back-references, because they run on up to 1 MiB of untrusted text.

`http_content_match` URLs must not contain credentials or a query parameter whose name looks like a secret (`token`, `key`, `sig`, `auth`, ...): the canonical URL of a probe monitor is shown in clear in monitor projections, like the PR URL of the PR CI monitor. Other monitor kinds keep `externalRef` redacted.

The 60-minute floor and the default of 4 attempts for agent `external_service` monitors (MON-1477) do not apply to probe monitors: a pending check does not start an agent run.

## Server behaviour

When a probe monitor is due, the scheduler (`dispatchClaimedIssueMonitor`) calls the hook in `server/src/microvac/probe-monitors/`.

| Result | Action |
| --- | --- |
| URL matched / run completed | Wake: `matched` / `completed` (with `conclusion`). |
| No match, non-2xx response, timeout, DNS or network error / run not completed, GitHub 5xx, rate limit | No wake. `nextCheckAt` += interval (clamped to `timeoutAt`). The attempt is counted. |
| Still pending at the last attempt, at `timeoutAt`, or on "check now" | Wake: `pending`, reason `attempts_exhausted`, `timeout` or `manual_check`. |
| Invalid URL or match, blocked address / no GitHub credential, token refused, run not found | Wake: `unchecked`, with the reason. The agent examines the target itself. |

A wake keeps the reason `issue_monitor_due`. The wake payload and the run context get a `probe` object: `kind`, `status`, `target`, `httpStatus`, `runStatus`, `conclusion`, `workflowName`, `headSha`, `attempt`, `maxAttempts`, `checkedAt`, `credentialSource`, `reason` and `summary`. The server posts the summary as one system comment on the issue and puts its id in `wakeCommentIds`. A reschedule writes the activity `issue.monitor_rescheduled` and does not wake the agent. After a wake, the monitor is cleared as for any other monitor.

## HTTP fetch and SSRF guard

`fetchHttpProbe` (`server/src/microvac/probe-monitors/http-probe.ts`):

- `GET` only, no cookies, no credentials, `user-agent: microvac-probe-monitor`.
- 10 s for the whole check, redirects included. At most 3 redirects; each hop is checked again and must stay `http`/`https`.
- The body is read up to 1 MiB; the match runs on that part.
- The host is resolved in the socket `lookup`, and the request is refused when any resolved address is private, loopback, link-local, cloud metadata (`169.254.169.254`, `fd00:ec2::254`), CGNAT, multicast, reserved, IPv4-mapped/NAT64/6to4 IPv6, or unique-local IPv6. The checked address is the address the socket connects to, so a DNS answer cannot change between the check and the connection. IP-literal hosts are checked before the request. Each request uses a fresh agent (no pooled socket).
- A blocked address wakes the agent once with `unchecked` / `blocked_address`: it will never succeed.

## Credentials (`github_workflow_run`)

The same sources as the PR CI monitor, through `resolvePrCiCredential`: the company GitHub connection, then a company secret `GITHUB_TOKEN` / `GH_TOKEN` / `PAPERCLIP_GITHUB_TOKEN`, then the server environment token for public repositories only (`company_token_required` otherwise). The token goes only into the `Authorization` header.

## Plugin gating (MON-1846, ADR 0032)

All three probe monitor kinds — `http_content_match`, `github_workflow_run`,
and `external_service` — dispatch only while the bundled plugin
`@microvac/plugin-probe-monitors` is on (Settings > Plugins). The engine
(`decide.ts`, `http-probe.ts`, `github-workflow.ts`, `policy.ts`) stays in
core and keeps running unconditionally — `server/src/microvac/watch-plan/*`
(MON-1834) imports it directly for its own deciders — only the
*registration* in the dispatch registry is plugin-gated, through
`server/src/microvac/probe-monitors/port.ts` (`probeMonitorsPort`, opened by
the plugin in its own Cordis context, same mechanism as
`taskRoutingPort`/`salesPort`, MON-1837).

Off: arming a new `http_content_match`, `github_workflow_run`, or
`external_service` monitor is refused with a 422 (`Monitor kind "..." is not available right now`,
`assertMonitorKindAvailable` in `services/issue-monitors.ts`); the heartbeat
never crashes. A monitor armed before the plugin was turned off keeps its
stored row and simply stops progressing until the plugin is back on.

On again: the plugin re-registers the same three kinds against the same
database (`attachProbeMonitorsDatabase`, called once by
`services/heartbeat/scheduling.ts` regardless of the plugin's on/off state)
and dispatch resumes from the stored row, with no data loss.

## Code

| Path | Role |
| --- | --- |
| `packages/shared/src/microvac/probe-monitors.ts` | Kinds, URL parsers, match spec, regex safety checks. |
| `cli/src/microvac/issue-monitor-probe.ts` | `microvac issue monitor-probe` (MON-1734): CLI exposure for `github_workflow_run` and `external_service`. |
| `packages/shared/src/validators/issue.ts` | `issueExecutionMonitorMatchSchema` and the optional `match` field. |
| `server/src/microvac/probe-monitors/http-probe.ts` | Guarded HTTP fetch. |
| `server/src/microvac/probe-monitors/github-workflow.ts` | Workflow run fetch (reuses the PR CI GitHub GET helper). |
| `server/src/microvac/probe-monitors/decide.ts` | Reschedule-or-wake decision. |
| `server/src/microvac/probe-monitors/scheduler-hook.ts` | Database update, comment, wake context. |
| `server/src/microvac/probe-monitors/policy.ts` | `externalRef` and `match` validation, redaction exception. |
| `server/src/microvac/probe-monitors/port.ts` | `probeMonitorsPort`: arms/disarms the three kinds in the dispatch registry while `@microvac/plugin-probe-monitors` is on. |
| `packages/microvac-probe-monitors/` | The bundled plugin itself (opens `probeMonitorsPort`; no UI). |
| `packages/paperclip-runner/src/protocol-actions/set-task-monitor.ts` | Runner tool schema (kinds and `match`). |

Hooks in upstream files: the monitor kind list (`packages/shared/src/constants.ts`), `normalizeIssueExecutionPolicy` and `redactIssueMonitorExternalRef` (`server/src/services/issue-execution-policy.ts`), `dispatchClaimedIssueMonitor` (`server/src/services/heartbeat/scheduling.ts`) and the execution prompt (`packages/paperclip-runner/src/contracts/runtime-context-prompts.ts`). No database migration: `match` lives in the `executionPolicy` JSON.
