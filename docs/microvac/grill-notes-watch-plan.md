# Grill notes — multi-check watch (watch plan)

Source request (14/12, Antoine, from MON-1762): a watcher that holds several checks (CI green, PR merged, release workflow done, npm published), re-checks periodically only the ones not yet validated, and hands back to the agent only at the right moment — a run only when something goes wrong. "Maybe as a plugin."

## Facts established before round 1

- MON-1762: 6 runs = 1 assignment + 5 `issue_monitor_due` wakes (17:10 CI failed, 17:42 CI failed/flake, 18:05 quality-release success but no release because commits were `refactor`, 18:25 PR #355 CI passed → agent merged, 18:31 quality-release cancelled by concurrency after MON-1763 merge). Agent re-armed a monitor by hand after each stage.
- Company MON, 10:48→18:31 today: 1000 heartbeat runs, 965 `cancelled` with `agent_wip_limit` before the adapter ran (0 tokens): 686 `issue_blockers_resolved` on MON-1634 (done), 48 each on MON-1751/1298/1750/1740 (`transient_failure_retry` + `issue_recovery_action_restored`). 35 real runs, of which 22 `issue_monitor_due`.
- Of the monitor wakes today: about 11 CI failed (needed, many are shard flakes), about 8 CI passed (avoidable with `mergeOnGreen` / next stage), 3 workflow completed success (release stage, avoidable when the result is the expected one), 1 pending exhausted.
- Existing monitor kinds (packages/shared/src/constants.ts:635): `external_service`, `github_pr_checks` (+ `mergeOnGreen`, ADR 0032), `http_content_match`, `github_workflow_run` (probe-monitors.md). One monitor per issue (`executionPolicy.monitor`, a single object); cleared after every wake. Dispatch hard-wired in `server/src/services/heartbeat/scheduling.ts:776-789` — no plugin registry for monitor kinds.
- ADR 0017 (native PR CI watch table) exists but the shipped mechanism is the monitor in executionPolicy.
- Related open: MON-1737 (semantic-release never publishes: rc moves faster than quality-release, concurrency cancels).

## Round 1

Asked: live WIP-loop damage (separate ticket?), home (core hook + Microvac plugin), sequencing (ordered vs parallel), anomaly handling (resume), flake auto-rerun.

Answers:
1. WIP loop → separate ticket now, out of this grill.
2. Core extension point "monitor kind" + Microvac plugin "watch plan" reusing the 4 existing checks.
3. Ordered list: each check starts when the previous passes and receives its output.
4. Verbatim: « A mais il se peut que le plan de check doivent redémarer de zéro genre si c'est une CI qui échoue on va fix le code et ca relance un run de CI de zéro ». [Reading: option A (wake with report, plan paused, resumed by the agent) + invalidation: a new push changes the head, so the CI check and everything after it restart from zero. Since CI is first in the PR plan, that is a full restart. Validated checks are kept only while their inputs are unchanged.]
5. Per-check setting, default: 1 automatic re-run of failed jobs before waking.
