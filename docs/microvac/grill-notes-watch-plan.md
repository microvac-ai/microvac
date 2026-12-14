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

## Round 2

1. Named templates configured in the plugin UI (per project); agent arms a template with its params, or passes an ad-hoc list.
2. Plan all green → server sets the task done without a wake (summary system comment), unless a review stage prevents it.
3. Merge is a plan step (merge commit, never squash, branch protection respected).
4. Concurrency-cancelled workflow run → follow automatically the newer run of the same workflow if it contains our commit; else wake.
5. v1 check types selected: PR CI, PR merge, npm new version (dist-tag). NOT selected: "GitHub workflow on a SHA". [Contradiction with 4 and with the template example → re-asked in round 3.]

## Facts before round 3

- npm `@microvac/cli`: dist-tags latest 0.1.1, beta 0.2.0-rc.91, last publish 2026-12-14T13:00Z; several rc merges since, nothing published (MON-1737). npm metadata has no `gitHead` → the npm check links the version to the semantic-release git tag `v<version>` and checks the tag contains the merge commit (settled by me).
- quality-release.yml: per-job concurrency (MON-1735); `release` job has a separate non-cancelling group.

## Round 3

1. Keep the "GitHub workflow on a SHA" check anyway (a red release run is seen at once). → v1 check types: PR CI, PR merge, workflow on a SHA, npm new version (+ existing URL content, external service).
2. Fix MON-1737 first, before the watcher.
3. Per-project setting "default template": `monitor-pr` arms that template automatically; old monitors stay usable.
4. Yes: checklist on the task page (state of each check, next check time, failure reason).
5. Success: on average at most 1 monitor-wake run per merged PR over 7 days (today ~3-5 per task).

## Correction after round 3

- ~~Since 13:00 nothing published (MON-1737)~~ WRONG. No feat/fix merge between 12:47 and 18:26 (only `refactor`), so no release was due. quality-release on 92c6f92 (18:30Z) published `0.2.0-rc.92` at 18:57Z (tag `microvac-v0.2.0-rc.92`, "Published release 0.2.0-rc.92 on rc channel"); npm dist-tag beta showed rc.91 at 19:00Z and rc.92 a few minutes later (registry lag). The livelock was fixed by MON-1735 (per-job concurrency, merged 03:29). MON-1737: in_review since 04:04 with no monitor, PR #336 (decouple npm publish) open, unmerged. Round 3 answer 2 rested on the wrong fact → re-asked in round 4.
- Tag format is `microvac-v<version>`, not `v<version>`.
- npm check must tolerate registry lag (minutes).

## Round 4

1. Close MON-1737 and PR #336 (superseded by MON-1735); npm step in the template from day 1. → Done: PR #336 closed with comment, MON-1737 cancelled with comment (14/12 ~19:05Z).
2. Templates: agents may propose a template or a change only through a decision card Antoine approves.
3. Auto-resume: a new commit pushed on the PR restarts the plan from the start; the agent can also re-arm itself.

## Settled by me (flag in synthesis)

- One monitor per task stays; a watch plan is one monitor of kind `watch_plan` holding N checks. Plan state + per-check history in a plugin-owned table (ADR 0037); `executionPolicy.monitor` points to it.
- The 4 existing kinds are re-registered through the new core registry with no behaviour change.
- Plugin bundled, off by default for other instances, on for Antoine's instance with the Microvac project default template.
- Default timeouts: PR CI 2 h, merge immediate (wake on refusal), workflow on SHA: run found within 15 min, completed within 1 h; npm: version visible within 30 min after the workflow passed. Overridable per template step.
- Flake re-run budget counted per head commit.
- Paused plan (after a failure wake) keeps polling the PR head at the plan interval; counts as a live wake path for the disposition guard; no second wake while paused unless the PR is merged/closed by someone else.
- Workflow-on-SHA: find the run of workflow `<name>` whose head is the merge SHA on the branch; if cancelled, follow the newest run of the same workflow whose head contains the SHA (GitHub compare); none → fail.
- npm check: package + dist-tag; passes when the dist-tag version's git tag (`<tagPrefix><version>`, Microvac: `microvac-v`) contains the merge SHA.
- Write actions (merge, re-run failed jobs) need a non-server-env token with write access; otherwise wake with the reason (as mergeOnGreen).
