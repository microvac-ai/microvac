# Monitor kind registry

ADR 0037 (`docs/microvac/adr/0037-watch-plan-monitor-plugin.md`) wants monitor
dispatch extensible by a trusted, in-process Microvac plugin instead of a
hardcoded switch in the heartbeat scheduler. MON-1767 is the first brick: a
registry the four existing monitor kinds (`github_pr_checks`,
`github_workflow_run`, `http_content_match`, `external_service`) go through
with no behavior change, and that a trusted plugin can extend at runtime.

## Two registries, two layers

- `packages/shared/src/microvac/monitor-kind-registry.ts` only tracks which
  `executionPolicy.monitor.kind` values validation accepts
  (`isKnownMonitorKind`). It backs the shared zod schema in
  `packages/shared/src/validators/issue.ts`, used by both the server and the
  UI.
- `server/src/microvac/monitor-registry.ts` is the dispatch registry:
  `registerMonitorKind(definition)` both registers the kind here and opens its
  validation in the shared registry above (`registerMonitorKind` is exported
  under the same name from each package; the server one calls the shared one
  internally).

A kind is unusable until something calls the server's `registerMonitorKind`.
All four built-in kinds now register only while their bundled plugin runs:
`github_pr_checks` while `@microvac/plugin-pr-ci-monitor` is on (MON-1852,
ADR 0017; see `docs/microvac/pr-ci-monitor.md#plugin-gating`), and
`http_content_match`, `github_workflow_run`, `external_service` while
`@microvac/plugin-probe-monitors` is on (MON-1846, ADR 0032; see
`docs/microvac/probe-monitors.md#plugin-gating`). A disabled plugin's kind is
refused with a 422 on a new arm attempt
(`assertMonitorKindAvailable`, `services/issue-monitors.ts`); an
already-armed monitor keeps its row and simply stops progressing. The
`set_task_monitor` runner tool checks every kind this way
(`services/native-runtime/paperclip-runner-tool-authority.ts`, unscoped); the
human-facing create/child-create/decomposition/PATCH routes check it only for
`github_pr_checks` so far (`composeIssueMonitorPolicy`,
`services/issue-monitors.ts`) — the probe kinds keep their pre-MON-1852
behavior there.

## `MonitorKindDefinition`

```ts
interface MonitorKindDefinition {
  kind: string;
  evaluate: (claimed, input) => Promise<MonitorRegistryEvaluation | null>;
  pendingSkipReason: string;
  mergedSkipReason?: string; // only a kind whose evaluate() can return "merged" (MON-1665)
  redactExternalRef?: (value: string, kind: string) => string | null | undefined;
  countsAsWakePath?: boolean; // defaults to true
}
```

- `evaluate` gets the same claimed-row and scheduling context the PR CI and
  probe monitor hooks always got (`monitor`, `nextAttemptCount`,
  `scheduledAtIso`, `now`, `activitySource`, `claimCondition`). It returns
  `null` when this monitor instance does not match (should not happen for a
  kind dispatched by its own registered name), `{ outcome: "rescheduled", ... }`
  to keep waiting, or `{ outcome: "wake", wakeContext }` for the final result.
  `dispatchClaimedIssueMonitor` (`heartbeat/scheduling.ts`) spreads
  `wakeContext` into the agent wakeup payload as-is, so each kind owns its own
  payload shape (`{ prCi: ... }`, `{ probe: ... }`, or whatever a plugin picks).
- `pendingSkipReason` / `mergedSkipReason` are the exact `reason` string
  `dispatchClaimedIssueMonitor` returns while this kind reschedules or (PR CI
  only) merges. They exist so a plugin's own reason strings never collide with
  the built-in kinds' `pr_ci_pending` / `pr_ci_merged` / `probe_pending`.
- `redactExternalRef` mirrors the kind-specific display rule the policy
  serializer already had (`services/issue-execution-policy.ts`,
  `redactIssueMonitorExternalRef`): return the displayable value, or
  `null`/`undefined` to redact it behind `REDACTED_ISSUE_MONITOR_EXTERNAL_REF`.
  Omitting it always redacts a non-empty value.
- `countsAsWakePath` feeds the issue disposition guard
  (`services/recovery/issue-graph-liveness.ts`,
  `hasUnconsumedIssueMonitorPath` / `hasScheduledIssueMonitorPath`): whether a
  live monitor of this kind counts as a path that can still wake the issue.
  Every kind defaults to `true`, matching behavior before the registry
  existed; an unregistered kind also defaults to `true`.

## Registering a kind (trusted, in-process plugins only)

Only a bundled Microvac plugin running in the server process can call
`registerMonitorKind` — it is a plain TypeScript import, not exposed through
the isolated SDK plugin sandbox. Call it once, at plugin load time:

```ts
import { registerMonitorKind } from "../../microvac/monitor-registry.js";

registerMonitorKind({
  kind: "my_plugin_probe",
  pendingSkipReason: "my_plugin_probe_pending",
  async evaluate(claimed, input) {
    const result = await checkSomething(claimed, input.monitor);
    if (!result.done) return { outcome: "rescheduled", nextCheckAt: result.nextCheckAt };
    return { outcome: "wake", wakeContext: { myPlugin: result.summary } };
  },
});
```

After that, `executionPolicy.monitor.kind: "my_plugin_probe"` passes
validation, and the heartbeat tick dispatches it like any built-in kind.

## Tests

- `server/src/microvac/monitor-registry.db.test.ts` plays a test plugin: it
  registers a fake kind, arms it on a task, ticks
  `heartbeatService(db).tickIssueMonitors`, and asserts the task is woken with
  the plugin's own `wakeContext` in the payload.
- The four built-in kinds keep their existing test suites unchanged
  (`server/src/microvac/pr-ci-monitor/`, `server/src/microvac/probe-monitors/`,
  `packages/shared/src/microvac/*.test.ts`,
  `server/src/services/issue-execution-policy.test.ts`,
  `server/src/services/recovery/issue-graph-liveness.test.ts`): the registry
  is a pass-through for them, not a rewrite of their logic. Since MON-1846,
  the probe-monitors suites arm `probeMonitorsPort` in their own setup (the
  way `@microvac/plugin-probe-monitors` does at runtime), because the three
  probe kinds no longer register unconditionally.
- `server/src/microvac/probe-monitors/port.test.ts`: the plugin's port
  itself — register/unregister, deferred arming until the database is
  attached, and that unregistering never touches a kind owned by another
  plugin.
- `server/src/microvac/pr-ci-monitor/registration-port.test.ts`: the same
  coverage for `prCiMonitorPort` (MON-1852), plus a scenario proving an
  armed `github_pr_checks` monitor stops progressing while the plugin is
  off and resumes once it is back on, with no data loss (the port never
  touches the stored row, only the in-memory kind registry).
